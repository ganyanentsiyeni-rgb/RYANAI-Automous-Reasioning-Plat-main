import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';


export type DatabaseEnvironment = 'u2eb' | 'staging' | 'production';

/**
 * Resolve one deployment's database contract. A process connects to one
 * environment at a time; it must never infer staging merely because NODE_ENV
 * is not production. Local/test runtimes default to the isolated U2EB contract.
 */
export function resolveDatabaseEnvironment(
  nodeEnvironment: string | undefined,
  explicitEnvironment?: string,
): DatabaseEnvironment {
  const requested = explicitEnvironment?.trim().toLowerCase();
  if (requested) {
    if (requested === 'u2eb' || requested === 'staging' || requested === 'production') {
      return requested;
    }
    throw new Error('RYANAI_DATABASE_ENVIRONMENT must be u2eb, staging, or production.');
  }

  const nodeEnv = nodeEnvironment?.trim().toLowerCase();
  if (nodeEnv === 'production') return 'production';
  if (nodeEnv === 'staging') return 'staging';
  return 'u2eb';
}

export interface DatabaseStoreConfig {
  adapter: 'postgresql' | 'redis' | 'mongodb';
  url_env: string;
  direct_url_env?: string;
  schema?: string;
  required?: boolean;
  required_tables?: string[];
  required_runtime_tables?: string[];
}

export interface DatabaseManifest {
  version: number;
  environments: Record<string, {
    primary: DatabaseStoreConfig;
    cache: DatabaseStoreConfig;
    audiobook?: DatabaseStoreConfig;
    documents?: DatabaseStoreConfig;
  }>;
  agent_runs: {
    table: string;
    schema: string;
    required_columns: string[];
    lifecycle: Record<string, unknown>;
  };
  runtime: Record<string, unknown>;
  governance: Record<string, unknown>;
  fleet_contract: {
    expected_agents: number;
    expected_workers: number;
    source_of_truth: string;
    note: string;
  };
}

const DEFAULT_MANIFEST_PATH = resolve(
  process.env.RYANAI_DATABASE_MANIFEST_PATH?.trim() || resolve(process.cwd(), 'database.yml'),
);

function resolvePlaceholders(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(/\$\{([A-Z0-9_]+)\}/g, (_match, name: string) => process.env[name] ?? '');
  }
  if (Array.isArray(value)) return value.map(resolvePlaceholders);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, resolvePlaceholders(child)]),
    );
  }
  return value;
}

export function loadDatabaseManifest(path = DEFAULT_MANIFEST_PATH): DatabaseManifest {
  const raw = parse(readFileSync(path, 'utf8')) as DatabaseManifest;
  if (!raw || raw.version !== 1 || !raw.environments) {
    throw new Error('Invalid database.yml: expected version 1 and environments.');
  }
  return resolvePlaceholders(raw) as DatabaseManifest;
}

export function getDatabaseStore(
  environment: string,
  store: 'primary' | 'cache' | 'audiobook' | 'documents' = 'primary',
  path = DEFAULT_MANIFEST_PATH,
): DatabaseStoreConfig {
  const manifest = loadDatabaseManifest(path);
  const env = manifest.environments[environment];
  if (!env) throw new Error(`database.yml has no environment '${environment}'.`);
  const config = env[store];
  if (!config) throw new Error(`database.yml has no '${store}' store for '${environment}'.`);
  return config;
}

export function getDatabaseUrl(
  environment: string,
  store: 'primary' | 'cache' | 'audiobook' | 'documents' = 'primary',
  useDirect = false,
  path = DEFAULT_MANIFEST_PATH,
): string | undefined {
  const config = getDatabaseStore(environment, store, path);
  const envName = useDirect && config.direct_url_env ? config.direct_url_env : config.url_env;
  return process.env[envName]?.trim() || undefined;
}

function sameStringSet(left: string[] | undefined, right: string[] | undefined): boolean {
  const a = [...(left ?? [])].sort();
  const b = [...(right ?? [])].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function assertDatabaseManifestContract(
  environment: string,
  path = DEFAULT_MANIFEST_PATH,
): void {
  const manifest = loadDatabaseManifest(path);
  const selected = manifest.environments[environment];
  if (!selected) throw new Error(`database.yml has no environment '${environment}'.`);

  const requiredEnvironments = ['u2eb', 'staging', 'production'];
  for (const name of requiredEnvironments) {
    if (!manifest.environments[name]) {
      throw new Error('database.yml must define the u2eb, staging and production environments.');
    }
  }

  const primary = selected.primary;
  const cache = selected.cache;
  const audiobook = selected.audiobook;
  const documents = selected.documents;

  if (primary.adapter !== 'postgresql' || primary.url_env !== 'DATABASE_URL') {
    throw new Error('database.yml primary store must use PostgreSQL DATABASE_URL.');
  }
  if (cache.adapter !== 'redis' || cache.url_env !== 'REDIS_URL' || cache.required !== false) {
    throw new Error('database.yml Redis cache must remain optional; Netlify runtime state is PostgreSQL-backed.');
  }
  if (!audiobook || audiobook.adapter !== 'postgresql'
    || audiobook.url_env !== 'AUDIOBOOK_DATABASE_URL'
    || audiobook.direct_url_env !== 'AUDIOBOOK_DATABASE_URL_UNPOOLED'
    || audiobook.required !== false) {
    throw new Error('database.yml audiobook store must declare optional Neon PostgreSQL with a separate direct migration URL.');
  }
  if (!documents || documents.adapter !== 'mongodb'
    || documents.url_env !== 'MONGODB_URI' || documents.required !== false) {
    throw new Error('database.yml documents store must declare optional MongoDB Atlas connectivity.');
  }
  if (primary.schema !== 'public') throw new Error('database.yml primary schema must be public.');

  // All three environments must describe the same schema contract while keeping
  // connection secrets and endpoint values outside the committed manifest.
  const canonical = manifest.environments.u2eb;
  for (const name of requiredEnvironments) {
    const candidate = manifest.environments[name];
    if (candidate.primary.adapter !== canonical.primary.adapter
      || candidate.primary.url_env !== canonical.primary.url_env
      || candidate.primary.schema !== canonical.primary.schema
      || !sameStringSet(candidate.primary.required_tables, canonical.primary.required_tables)
      || !sameStringSet(candidate.primary.required_runtime_tables, canonical.primary.required_runtime_tables)
      || candidate.cache.adapter !== canonical.cache.adapter
      || candidate.cache.url_env !== canonical.cache.url_env
      || candidate.cache.required !== canonical.cache.required
      || candidate.audiobook?.adapter !== canonical.audiobook?.adapter
      || candidate.audiobook?.url_env !== canonical.audiobook?.url_env
      || candidate.audiobook?.direct_url_env !== canonical.audiobook?.direct_url_env
      || candidate.audiobook?.required !== canonical.audiobook?.required
      || !sameStringSet(candidate.audiobook?.required_tables, canonical.audiobook?.required_tables)
      || candidate.documents?.adapter !== canonical.documents?.adapter
      || candidate.documents?.url_env !== canonical.documents?.url_env
      || candidate.documents?.required !== canonical.documents?.required) {
      throw new Error('database.yml ' + name + ' environment schema contracts must match the canonical U2EB contract.');
    }
  }
  const requiredPrimaryTables = [
    'users', 'agent_runs', 'agent_handoffs', 'agent_brain_health', 'agent_run_evidence',
  ];
  const requiredRuntimeTables = [
    'coding_tasks', 'communication_conversations', 'communication_messages',
    'checkpoints', 'checkpoint_blobs', 'checkpoint_writes', 'checkpoint_migrations',
    'runtime_state', 'runtime_rate_limits',
  ];

  for (const table of requiredPrimaryTables) {
    if (primary.required_tables?.includes(table) !== true) {
      throw new Error('database.yml ' + environment + ' primary store must require table: ' + table + '.');
    }
  }
  for (const table of requiredRuntimeTables) {
    if (primary.required_runtime_tables?.includes(table) !== true) {
      throw new Error('database.yml ' + environment + ' primary store must require runtime table: ' + table + '.');
    }
  }

}
