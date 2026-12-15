import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));

// A syntax error in one script breaks every lint and test job that loads it,
// so each repository script must parse on its own. Uses only Node built-ins.
test('every scripts/*.mjs and scripts/*.js file parses as JavaScript', () => {
  const files = readdirSync(scriptsDir).filter((name) => /\.(mjs|js)$/.test(name));
  assert.ok(files.length > 0, 'expected JavaScript files in scripts/');

  const failures = [];
  for (const name of files) {
    try {
      execFileSync(process.execPath, ['--check', join(scriptsDir, name)], { stdio: 'pipe' });
    } catch (error) {
      const detail = String(error.stderr ?? error.message).split('\n').slice(0, 3).join(' | ');
      failures.push(`${name}: ${detail}`);
    }
  }

  assert.deepEqual(failures, [], 'scripts must parse as JavaScript');
});
