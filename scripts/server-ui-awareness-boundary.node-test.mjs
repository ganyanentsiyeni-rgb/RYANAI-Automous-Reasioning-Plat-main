import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// tsconfig.server.json has no DOM lib. src/lib/uiAwareness.ts depends on DOM
// globals (window, HTMLElement, CustomEvent). Any module the server typecheck
// reaches, directly or through other modules, must avoid importing it. Type-only
// imports count, because TypeScript still checks the imported file. Server code
// must import shared types from the DOM-free src/lib/uiAwarenessTypes.ts instead.

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const serverDirs = ['server', 'agent'];
const sharedTypesFile = join(srcDir, 'lib/uiAwarenessTypes.ts');
const domModule = join(srcDir, 'lib/uiAwareness.ts');

// Matches `from 'x'`, `import 'x'` and `import('x')`, including `import type` and `export ... from`.
const IMPORT_SPECIFIER = /\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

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

// Resolves a specifier to a source file under src/, or null for packages and unresolvable paths.
function resolveSpecifier(specifier, fromFile) {
  let base;
  if (specifier.startsWith('@/')) base = join(srcDir, specifier.slice(2));
  else if (specifier.startsWith('.')) base = resolve(dirname(fromFile), specifier);
  else return null;

  const stem = base.replace(/\.(js|ts|tsx)$/, '');
  for (const candidate of [`${stem}.ts`, `${stem}.tsx`, join(stem, 'index.ts'), join(stem, 'index.tsx')]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

test('no module reachable from server or agent code imports the DOM-dependent uiAwareness module', async () => {
  const queue = [];
  for (const dir of serverDirs) {
    for (const file of await sourceFiles(join(srcDir, dir))) {
      queue.push({ file, chain: [relative(srcDir, file)] });
    }
  }

  const visited = new Set();
  const offenders = [];
  while (queue.length > 0) {
    const { file, chain } = queue.shift();
    if (visited.has(file)) continue;
    visited.add(file);

    if (file === domModule) {
      offenders.push(chain.join(' -> '));
      continue;
    }

    const text = await readFile(file, 'utf8');
    for (const match of text.matchAll(IMPORT_SPECIFIER)) {
      const target = resolveSpecifier(match[1], file);
      if (target && !visited.has(target)) {
        queue.push({ file: target, chain: [...chain, relative(srcDir, target)] });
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
