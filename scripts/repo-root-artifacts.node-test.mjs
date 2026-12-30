import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

test('the repository root contains no zero-byte stray artifacts', async () => {
  const empty = [];
  for (const name of await readdir(repoRoot)) {
    const info = await stat(join(repoRoot, name));
    if (info.isFile() && info.size === 0) empty.push(name);
  }
  assert.deepEqual(
    empty,
    [],
    'zero-byte files at the repo root are accidental shell-redirect or npm-spec artifacts: ' + empty.join(', '),
  );
});

test('no repository-root script overwrites a source directory', async () => {
  // A stale root generator that writes into src/ silently replaces a live module.
  const writer = /\b(?:writeFile(?:Sync)?|write_text|open)\s*\(\s*['"`](?:src|scripts|apps)\//;
  const writers = [];
  for (const name of await readdir(repoRoot)) {
    if (!/\.(?:m?js|cjs|ts|py)$/.test(name)) continue;
    const info = await stat(join(repoRoot, name));
    if (!info.isFile()) continue;
    if (writer.test(await readFile(join(repoRoot, name), 'utf8'))) writers.push(name);
  }
  assert.deepEqual(
    writers,
    [],
    'root-level scripts must not overwrite source files (stale generators replace live modules): ' + writers.join(', '),
  );
});
