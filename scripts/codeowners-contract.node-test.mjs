import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// GitHub asks code owners for review only when the file exists at one of its
// standard locations. This contract pins the owner catch-all. Enforcement is a
// separate branch-protection setting ("Require review from Code Owners").
const codeowners = fileURLToPath(new URL('../.github/CODEOWNERS', import.meta.url));

test('CODEOWNERS requests review from the repository owner on every path', async () => {
  const rules = (await readFile(codeowners, 'utf8'))
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/));
  const catchAll = rules.filter(([pattern]) => pattern === '*');
  assert.equal(catchAll.length, 1, 'exactly one catch-all rule');
  assert.deepEqual(catchAll[0], ['*', '@ganyanentsiyeni-rgb']);
});
