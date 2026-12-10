import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Netlify bundles functions into platform-managed directories. Never assume
// process.cwd() is the repository root when resolving the database contract.
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const configuredManifest = process.env.RYANAI_DATABASE_MANIFEST_PATH?.trim();

if (configuredManifest && !existsSync(configuredManifest)) {
  throw new Error('RYANAI_DATABASE_MANIFEST_PATH does not point to an included database.yml file.');
}

const manifestCandidates = [
  configuredManifest,
  resolve(projectRoot, 'database.yml'),
  resolve(process.cwd(), 'database.yml'),
  resolve(process.cwd(), '../../database.yml'),
].filter((candidate) => typeof candidate === 'string' && candidate.length > 0);

const manifestPath = manifestCandidates.find((candidate) => existsSync(candidate));
if (!manifestPath) {
  throw new Error('Netlify worker runtime cannot locate the included database.yml contract.');
}

process.env.RYANAI_NETLIFY_SERVER = 'true';
process.env.RYANAI_REPOSITORY_ROOT = process.env.RYANAI_REPOSITORY_ROOT?.trim() || projectRoot;
process.env.RYANAI_DATABASE_MANIFEST_PATH = manifestPath;
