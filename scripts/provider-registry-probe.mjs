import { listProviderRegistry } from '../src/agent/providerRegistry.ts';
import { probeConfiguredProviders, RYANAI_PROVIDER_PROBE_IDS } from '../src/agent/providerHealth.ts';

const args = process.argv.slice(2);
const execute = args.includes('--execute');
const help = args.includes('--help');
const selected = [];
for (let index = 0; index < args.length; index += 1) {
  if (args[index] === '--provider') {
    const value = args[index + 1];
    if (!value) throw new Error('--provider requires a provider id.');
    selected.push(value);
    index += 1;
  } else if (args[index].startsWith('--provider=')) {
    selected.push(args[index].slice('--provider='.length));
  } else if (!['--execute', '--help'].includes(args[index])) {
    throw new Error('Unknown argument. Use --help for usage.');
  }
}
if (help) {
  console.log('Usage: npm run provider:probe:local -- [--provider <id>] [--execute]');
  console.log('Without --execute, prints configuration metadata only and makes no network requests.');
  console.log('With --execute, performs live challenge inference. No database writes are made.');
  console.log('GigaChat remains evaluation-only; Ollama must be reachable from this host/container.');
  console.log('OrcaCyber requires explicit ORCA_MODEL_ALLOWLIST, ORCAROUTER_API_KEY and development evaluation approval.');
  process.exit(0);
}
const providerIds = selected.length ? selected : [...RYANAI_PROVIDER_PROBE_IDS];
const allowed = new Set(RYANAI_PROVIDER_PROBE_IDS);
const invalid = providerIds.filter((id) => !allowed.has(id));
if (invalid.length) {
  console.error(JSON.stringify({ error: 'Unsupported provider id.', invalid }));
  process.exit(2);
}
if (!execute) {
  const registry = listProviderRegistry(process.env)
    .filter((item) => providerIds.includes(item.providerId))
    .map((item) => ({
      providerId: item.providerId,
      configured: item.configured,
      endpointHost: new URL(item.endpoint).hostname,
      modelAllowlist: item.modelAllowlist,
      adapter: item.adapter,
    }));
  console.log(JSON.stringify({ mode: 'dry-run', networkRequests: 0, databaseWrites: 0, providers: registry }, null, 2));
  process.exit(0);
}
const results = await probeConfiguredProviders(process.env, undefined, providerIds);
const safeResults = results.map((item) => ({
  providerId: item.providerId,
  status: item.status,
  model: item.model,
  latencyMs: item.latencyMs,
  checkedAt: item.checkedAt,
  lastError: item.lastError,
  ...(item.endpointReachable === undefined ? {} : { endpointReachable: item.endpointReachable }),
  ...(item.modelCount === undefined ? {} : { modelCount: item.modelCount }),
  ...(item.modelAvailable === undefined ? {} : { modelAvailable: item.modelAvailable }),
}));
console.log(JSON.stringify({ mode: 'live', databaseWrites: 0, providers: safeResults }, null, 2));
if (safeResults.some((item) => item.status !== 'HEALTHY')) process.exitCode = 1;
