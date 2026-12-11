import { resolveSupabaseSessionPoolerUrl } from './supabasePooler.ts';
import { assertDatabaseManifestContract, getDatabaseStore } from '../config/databaseConfig.js';

export interface ConnectionUrls {
  databaseUrl: string;
  redisUrl: string;
}

function localDevelopmentDatabaseUrl(): string {
  const url = new URL('postgresql:' + '//localhost:5432/ryanai');
  url.username = 'postgres';
  url.password = 'postgres';
  return url.toString();
}

function parseProductionDatabaseUrl(value: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(
      'Invalid DATABASE_URL: expected a complete PostgreSQL connection URI (postgresql:// or postgres://). Percent-encode reserved characters in the username or password. Credentials are not logged.',
    );
  }

  if (
    (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:')
    || !parsed.hostname
  ) {
    throw new Error(
      'Invalid DATABASE_URL: expected a PostgreSQL URI with a hostname. Credentials are not logged.',
    );
  }

  return parsed;
}

function isSupabaseDatabaseUrl(value: string): boolean {
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    return /^db\.[a-z0-9]{20}\.supabase\.co$/.test(hostname)
      || hostname.endsWith('.pooler.supabase.com');
  } catch {
    return false;
  }
}

function assertDatabaseUrlMatchesSupabaseProject(databaseUrl: string, supabaseUrl: string): void {
  let database: URL;
  let project: URL;
  try {
    database = new URL(databaseUrl);
    project = new URL(supabaseUrl);
  } catch {
    throw new Error('Invalid Supabase project or DATABASE_URL configuration. Credentials are not logged.');
  }

  const projectMatch = project.hostname.toLowerCase().match(/^([a-z0-9]{20})\.supabase\.co$/);
  if (project.protocol !== 'https:' || !projectMatch) {
    throw new Error('SUPABASE_URL must identify the configured Supabase project. Credentials are not logged.');
  }

  const projectRef = projectMatch[1];
  const databaseHost = database.hostname.toLowerCase();
  if (databaseHost === `db.${projectRef}.supabase.co`) return;

  if (databaseHost.endsWith('.pooler.supabase.com')) {
    let username: string;
    try {
      username = decodeURIComponent(database.username);
    } catch {
      throw new Error('DATABASE_URL has an invalid PostgreSQL username encoding. Credentials are not logged.');
    }
    const usernameProjectRef = username.split('.').slice(1).join('.').toLowerCase();
    // An unqualified legacy username is safe to normalize because the pooler
    // resolver rewrites it to the project-qualified form before connecting.
    // If a project suffix is present, it must match the configured project.
    if (!usernameProjectRef || usernameProjectRef === projectRef) return;
    throw new Error(
      'DATABASE_URL Session Pooler username identifies a different Supabase project than SUPABASE_URL. Credentials are not logged.',
    );
  }

  throw new Error(
    'DATABASE_URL must target the Supabase project configured by SUPABASE_URL. Credentials are not logged.',
  );
}

/**
 * Resolve required service URLs without silently selecting local services in production.
 * Supabase production URLs are normalized to the explicitly configured Session Pooler
 * endpoint before either Prisma or node-postgres receives the connection string.
 * Local defaults remain available only for development and test environments.
 */
export function resolveConnectionUrls(
  nodeEnv: string,
  databaseUrl?: string,
  redisUrl?: string,
  supabaseUrl?: string,
  sessionPoolerHost?: string,
  sslRootCertPath?: string,
  localCompose = false,
  allowLocalDisposableDatabase = false,
  netlifyServerRuntime = process.env.RYANAI_NETLIFY_SERVER === 'true',
): ConnectionUrls {
  let database = databaseUrl?.trim();
  const redis = redisUrl?.trim();

  const strictRuntime = nodeEnv === 'production' || nodeEnv === 'staging';
  // Tests must never inherit a hosted Supabase DATABASE_URL from a dotenv
  // overlay. Keep explicit loopback test databases, but fall back to the
  // isolated local default when the inherited URL is hosted.
  if (nodeEnv === 'test' && database && isSupabaseDatabaseUrl(database)) {
    database = undefined;
  }
  const manifestEnvironment = strictRuntime ? nodeEnv : 'staging';
  assertDatabaseManifestContract(manifestEnvironment);
  const primaryStore = getDatabaseStore(manifestEnvironment, 'primary');
  const cacheStore = getDatabaseStore(manifestEnvironment, 'cache');

  const isLocalDisposableSupabaseDatabase = allowLocalDisposableDatabase && (() => {
    try {
      const parsed = new URL(database ?? '');
      return ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname)
        && Boolean(parsed.port || '5432');
    } catch {
      return false;
    }
  })();

  const isLocalComposeDatabase = localCompose && (() => {
    try {
      const parsed = new URL(database ?? '');
      return parsed.hostname === 'postgres' && (parsed.port || '5432') === '5432';
    } catch {
      return false;
    }
  })();

  if (strictRuntime && database) {
    parseProductionDatabaseUrl(database);

    // Hosted staging/production must never silently bind to an arbitrary
    // PostgreSQL service. The primary database is the explicitly mapped
    // Supabase project; only the two opt-in local test/Compose modes are exempt.
    if (!isLocalComposeDatabase && !isLocalDisposableSupabaseDatabase) {
      if (!supabaseUrl?.trim()) {
        throw new Error(
          'Missing required Supabase project mapping: set SUPABASE_URL to the project that owns the primary RyanAI database. Credentials are not logged.',
        );
      }
      if (!sessionPoolerHost?.trim()) {
        throw new Error(
          'Missing required Supabase Session Pooler mapping: set SUPABASE_SESSION_POOLER_HOST to the exact host copied from Supabase Connect. Credentials are not logged.',
        );
      }
      assertDatabaseUrlMatchesSupabaseProject(database, supabaseUrl);
    }
  }

  if (database && isSupabaseDatabaseUrl(database)) {
    const pooler = resolveSupabaseSessionPoolerUrl(
      database,
      supabaseUrl,
      sessionPoolerHost,
      sslRootCertPath,
    );

    if (
      pooler.reason !== 'rewritten'
      && pooler.reason !== 'already-pooled'
    ) {
      throw new Error(
        `Invalid Supabase Session Pooler configuration (${pooler.reason}). Set SUPABASE_URL and the exact SUPABASE_SESSION_POOLER_HOST copied from Supabase Connect; ensure DATABASE_URL contains the database password. Credentials are not logged.`,
      );
    }

    database = pooler.databaseUrl;
  }

  if (strictRuntime) {
    const missing = [
      !database ? primaryStore.url_env : undefined,
      !redis && !netlifyServerRuntime ? cacheStore.url_env : undefined,
    ].filter(Boolean);

    if (missing.length) {
      throw new Error(
        `Missing required production connection configuration: ${missing.join(', ')}. Set these variables before starting the API.`,
      );
    }
  }

  return {
    databaseUrl: database || localDevelopmentDatabaseUrl(),
    redisUrl: redis || (netlifyServerRuntime || strictRuntime ? '' : 'redis://localhost:6379'),
  };
}


/**
 * Prevent production and staging API processes from listening when required
 * infrastructure failed its startup connectivity check. Local development and
 * isolated tests retain degraded-start behavior.
 */
export function assertProductionDependencies(
  nodeEnv: string,
  services: {
    database: boolean;
    runtimeStateStore: boolean;
    agentCheckpointer: boolean;
    threeDatabaseStoresRequired?: boolean;
    audiobookStore?: boolean;
    documentsStore?: boolean;
  },
): void {
  if (nodeEnv !== 'production' && nodeEnv !== 'staging') return;

  const unavailable = [
    !services.database ? 'PostgreSQL' : undefined,
    !services.runtimeStateStore ? 'durable runtime-state store' : undefined,
    !services.agentCheckpointer ? 'agent checkpointer' : undefined,
    services.threeDatabaseStoresRequired && !services.audiobookStore ? 'required Neon audiobook store' : undefined,
    services.threeDatabaseStoresRequired && !services.documentsStore ? 'required MongoDB documents store' : undefined,
  ].filter(Boolean);

  if (unavailable.length) {
    throw new Error(
      `${nodeEnv} startup blocked: required dependency checks failed for ${unavailable.join(', ')}. The API listener was not started.`,
    );
  }
}
