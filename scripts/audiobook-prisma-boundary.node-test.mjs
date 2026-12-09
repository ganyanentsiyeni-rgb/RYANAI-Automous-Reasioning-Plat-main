import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) results.push(...await sourceFiles(path));
    else if (/\.(?:ts|tsx|js|jsx)$/.test(entry.name)) results.push(path);
  }
  return results;
}

test('audiobook Prisma client stays on the server-only boundary', async () => {
  const serverClient = join(root, 'src/server/audiobookPrisma.ts');
  const legacyClient = join(root, 'src/lib/audiobookPrisma.ts');
  const config = JSON.parse(await readFile(join(root, 'tsconfig.app.json'), 'utf8'));
  const excluded = config.exclude ?? [];

  assert.ok((await stat(serverClient)).isFile(), 'server-only Prisma client must exist');
  await assert.rejects(stat(legacyClient), 'shared lib must not contain the server-only Prisma client');
  assert.ok(
    excluded.some((entry) => entry === 'src/server/**' || entry === 'src/server/**/*'),
    'browser TypeScript project must exclude server modules',
  );

  const browserRoots = [
    'src/pages',
    'src/components',
    'src/hooks',
    'src/store',
    'src/lib',
    'src/shared',
    'src/services',
  ];
  const files = (await Promise.all(browserRoots.map((path) => sourceFiles(join(root, path))))).flat();
  const offenders = [];
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    if (/(?:from\s*|import\s*\()(['"])(?:@\/lib\/audiobookPrisma|@\/server\/audiobookPrisma|\.\.\/server\/audiobookPrisma)/.test(source)) {
      offenders.push(relative(root, file));
    }
  }
  assert.deepEqual(offenders, [], 'browser source must not import the server-only audiobook Prisma client');

  const launcher = await readFile(join(root, 'src/server/launcher.ts'), 'utf8');
  const worker = await readFile(join(root, 'scripts/audiobook-render-worker.ts'), 'utf8');
  assert.ok(launcher.includes("from './audiobookPrisma.js'"));
  const clientSource = await readFile(serverClient, 'utf8');
  assert.equal(clientSource.split("from '../config/databaseConfig.js'").length - 1, 1,
    'audiobook Prisma module must import the database manifest exactly once');
  assert.equal(clientSource.split('export function getAudiobookPrismaClient').length - 1, 1,
    'audiobook Prisma client must expose exactly one environment-aware resolver');
  assert.equal(clientSource.split('import {').filter((line) => line.includes('getDatabaseUrl')).length, 1,
    'audiobook Prisma client must import the manifest resolver exactly once');
  assert.equal(clientSource.split("from '../config/databaseConfig.js'").length - 1, 1,
    'audiobook Prisma module must have exactly one database manifest import');
  assert.ok(clientSource.includes('resolveDatabaseEnvironment'),
    'audiobook client must use the central environment resolver');
  assert.ok(clientSource.includes("getDatabaseUrl(environment, 'audiobook')"),
    'audiobook client must resolve its URL from database.yml');
  assert.ok(!clientSource.includes("process.env.NODE_ENV === 'production' ? 'production' : 'staging'"),
    'audiobook client must not invent a separate environment fallback');
  const readinessSource = await readFile(join(root, 'src/server/launcher.ts'), 'utf8');
  assert.equal(readinessSource.split('inspectAudiobookStore(audiobookPrisma, databaseEnvironment)').length - 1, 1,
    'readiness must use one authoritative audiobook connection/schema probe');
  assert.ok(readinessSource.includes('audiobookReady = audiobookStatus.connected'),
    'readiness must expose the result of the authoritative audiobook probe');
  const readinessSource = await readFile(join(root, 'src/server/launcher.ts'), 'utf8');
  assert.equal(readinessSource.split('inspectAudiobookStore(audiobookPrisma, databaseEnvironment)').length - 1, 1,
    'readiness must run one authoritative audiobook connection/schema inspection');
  assert.equal(readinessSource.split('audiobookReady = audiobookStatus.connected && audiobookStatus.schemaReady').length - 1, 1,
    'audiobook readiness must require both connection and schema readiness');
  assert.match(worker, /from ['"]\.\.\/src\/server\/audiobookPrisma\.js['"]/);
});
