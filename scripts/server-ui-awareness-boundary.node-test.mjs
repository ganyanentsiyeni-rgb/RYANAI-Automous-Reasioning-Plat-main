import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// tsconfig.server.json has no DOM lib. src/lib/uiAwareness.ts depends on DOM
// globals (window, HTMLElement, CustomEvent), so server-side modules must import
// shared types from the DOM-free src/lib/uiAwarenessTypes.ts instead. Otherwise
// the DOM file enters the API typecheck and fails it.

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const serverDirs = ['server', 'agent'];
const sharedTypesFile = join(srcDir, 'lib/uiAwarenessTypes.ts');

async function sourceFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await sourceFiles(full)));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

test('server-side modules do not import the DOM-dependent uiAwareness module', async () => {
  const offenders = [];
  for (const dir of serverDirs) {
    for (const file of await sourceFiles(join(srcDir, dir))) {
      const text = await readFile(file, 'utf8');
      if (/from\s*['"][^'"]*lib\/uiAwareness(?:\.[jt]s)?['"]/.test(text)) {
        offenders.push(relative(srcDir, file));
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('shared UI-awareness types module exists and contains no DOM globals', async () => {
  const text = await readFile(sharedTypesFile, 'utf8');
  assert.match(text, /export interface RyanAiReasoningUiContext\b/);
  assert.doesNotMatch(text, /\b(window|document|HTMLElement|CustomEvent)\b/);
});
