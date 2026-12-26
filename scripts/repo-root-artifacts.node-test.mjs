import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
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
