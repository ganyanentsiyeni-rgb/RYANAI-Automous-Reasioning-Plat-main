import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Regression guard: any src/ module that calls a helper exported from
// src/lib/uiAwareness.ts must import that helper from the module (or define it
// locally). Missing imports only surface at runtime as ReferenceError, so this
// contract is checked statically with no dependencies.

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const uiAwarenessFile = fileURLToPath(new URL('../src/lib/uiAwareness.ts', import.meta.url));

const uiAwarenessSource = await readFile(uiAwarenessFile, 'utf8');
const exportedHelpers = [...uiAwarenessSource.matchAll(/^export function (\w+)/gm)].map((match) => match[1]);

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

// Local names bound by an import from lib/uiAwareness (handles aliases and type-only imports).
function localNamesImportedFromUiAwareness(text) {
  const names = new Set();
  const importPattern = /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"][^'"]*lib\/uiAwareness(?:\.[jt]s)?['"]/g;
  for (const match of text.matchAll(importPattern)) {
    for (const part of match[1].split(',')) {
      const local = part.trim().split(/\s+as\s+/).pop().replace(/^type\s+/, '').trim();
      if (local) names.add(local);
    }
  }
  return names;
}

test('uiAwareness exports are discoverable', () => {
  assert.ok(exportedHelpers.includes('publishRyanAiCollaborationEvent'), 'expected publishRyanAiCollaborationEvent to be exported');
});

test('every uiAwareness helper called from src is imported from that module', async () => {
  const offenders = [];
  for (const file of await sourceFiles(srcDir)) {
    if (file === uiAwarenessFile) continue;
    const text = await readFile(file, 'utf8');
    const imported = localNamesImportedFromUiAwareness(text);
    for (const name of exportedHelpers) {
      const called = new RegExp(`(?<![.\\w])${name}\\s*\\(`).test(text);
      const definedLocally = new RegExp(`(?:function|const|let)\\s+${name}\\b`).test(text);
      if (called && !definedLocally && !imported.has(name)) {
        offenders.push(`${relative(srcDir, file)} calls ${name}() without importing it from lib/uiAwareness`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});
