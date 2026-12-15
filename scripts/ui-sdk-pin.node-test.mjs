import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const packageLock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));

 test('UI SDK React pin matches the build-verified beta.24 release and lockfile', () => {
  assert.equal(packageJson.devDependencies?.['@ui-sdk/react'] ?? packageJson.dependencies?.['@ui-sdk/react'], '0.1.0-beta.24');
  assert.equal(packageLock.packages?.[''].devDependencies?.['@ui-sdk/react'] ?? packageLock.packages?.[''].dependencies?.['@ui-sdk/react'], '0.1.0-beta.24');
  assert.equal(packageLock.packages?.['node_modules/@ui-sdk/react']?.version, '0.1.0-beta.24');
  assert.equal(packageLock.packages?.['node_modules/@ui-sdk/react']?.resolved, 'https://registry.npmjs.org/@ui-sdk/react/-/react-0.1.0-beta.24.tgz');
});
