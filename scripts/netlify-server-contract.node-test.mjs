import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');

const [netlifyToml, serverEntry, launcher, databaseConfig, packageJson] = await Promise.all([
  read('netlify.toml'),
  read('netlify/server/index.mjs'),
  read('src/server/launcher.ts'),
  read('src/config/databaseConfig.ts'),
  read('package.json').then(JSON.parse),
]);

test('Netlify builds static assets before the server output that shares dist/', () => {
  const command = netlifyToml.match(/^\s*command\s*=\s*"([^"]+)"/m)?.[1] ?? '';
  assert.ok(command.indexOf('npm run build:web') >= 0);
  assert.ok(command.indexOf('npm run build:server') > command.indexOf('npm run build:web'));
  assert.equal(netlifyToml.includes('from = "/*"'), false, 'a catch-all rewrite must not shadow the API server');
  assert.match(netlifyToml, /\[server\.scale\][\s\S]*?max = 1/);
});

test('Netlify Server bootstraps the canonical Fastify runtime and awaits its listener', () => {
  assert.match(serverEntry, /RYANAI_NETLIFY_SERVER\s*=\s*'true'/);
  assert.match(serverEntry, /RYANAI_DATABASE_MANIFEST_PATH/);
  assert.match(serverEntry, /RYANAI_NETLIFY_SPA_FILE/);
  assert.match(serverEntry, /dist\/server\/server\/launcher\.js/);
  assert.match(serverEntry, /await serverStarted/);
  assert.match(launcher, /process\.env\.PORT/);
  assert.match(launcher, /fastify\.listen\(\{ port: config\.port, host: config\.host \}\)/);
  assert.match(launcher, /export const serverStarted = start\(\)/);
});

test('Netlify SPA fallback never converts API, health, WebSocket, or asset 404s into HTML', () => {
  assert.match(launcher, /fastify\.setNotFoundHandler/);
  assert.match(launcher, /pathname === '\/api' \|\| pathname\.startsWith\('\/api\/'\)/);
  assert.match(launcher, /'\/livez', '\/health', '\/readyz', '\/studio-worker\/readyz', '\/ws'/);
  assert.match(launcher, /Boolean\(extname\(pathname\)\)/);
  assert.match(launcher, /request\.method === 'GET' \|\| request\.method === 'HEAD'/);
  assert.match(launcher, /Scheduler remains disabled on the request-scaled Netlify Server/);
  assert.match(launcher, /Alert polling remains disabled on the request-scaled Netlify Server/);
  assert.match(netlifyToml, /"dist\/index\.html"/);
});

test('Netlify runtime can resolve the committed database contract without relying on cwd', () => {
  assert.match(databaseConfig, /RYANAI_DATABASE_MANIFEST_PATH/);
  assert.match(serverEntry, /database\.yml/);
  assert.match(netlifyToml, /"database\.yml"/);
});

test('the Netlify runtime contract test is part of the repository validation command', () => {
  assert.equal(packageJson.scripts['test:netlify-server'], 'node --test scripts/netlify-server-contract.node-test.mjs');
  assert.match(packageJson.scripts.validate, /npm run test:netlify-server/);
});
