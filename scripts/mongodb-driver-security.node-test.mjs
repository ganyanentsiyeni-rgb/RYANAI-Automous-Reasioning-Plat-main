import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));

test('MongoDB Node.js driver stays on the patched SRV-validation release', () => {
  assert.equal(manifest.dependencies.mongodb, '^7.10.0');
  assert.equal(lock.packages[''].dependencies.mongodb, manifest.dependencies.mongodb);
  const driver = lock.packages['node_modules/mongodb'];
  assert.equal(driver.version, '7.10.0');
  assert.equal(driver.resolved, 'https://registry.npmjs.org/mongodb/-/mongodb-7.10.0.tgz');
  assert.match(driver.integrity, /^sha512-/);
  assert.equal(lock.packages['node_modules/bson'].version, '7.3.4');
  assert.equal(lock.packages['node_modules/mongodb-connection-string-url'].version, '7.0.2');
  assert.equal(lock.packages['node_modules/@types/whatwg-url'].version, '13.0.0');

  const installedDrivers = Object.entries(lock.packages)
    .filter(([path]) => path === 'node_modules/mongodb' || path.endsWith('/node_modules/mongodb'))
    .map(([, entry]) => entry.version);
  assert.ok(installedDrivers.length > 0);
  for (const version of installedDrivers) {
    const [major, minor] = version.split('.').map(Number);
    assert.ok(major > 7 || (major === 7 && minor >= 8),
      'vulnerable MongoDB driver version remains in lockfile: ' + version);
  }
});

console.log('MongoDB driver security contract: OK');