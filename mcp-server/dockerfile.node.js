import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const dockerfile = readFileSync(new URL('./Dockerfile', import.meta.url), 'utf8');
const runtimeSources = [
  'index.js',
  'http.js',
  'provider-router.js',
  'stdio.js',
  'health-url.js',
  'tool-registry.js',
  'delegation.js',
];

test('MCP runtime image copies every local server module', () => {
  const copyLines = dockerfile.split(/\r?\n/).filter((line) => /^COPY\s/.test(line));
  for (const source of runtimeSources) {
    assert.ok(
      copyLines.some((line) => line.split(/\s+/).slice(1, -1).some((entry) => entry.endsWith('/' + source))),
      `MCP Dockerfile must copy runtime module ${source}`,
    );
  }
});


test('MCP Dockerfile copies the canonical tool registry contract', () => {
  const copyLines = dockerfile.split(/\r?\n/).filter((line) => /^COPY\s/.test(line));
  assert.ok(
    copyLines.some((line) => line.includes('src/mcp/canonical-tool-registry.json') && line.includes('/app/src/mcp/canonical-tool-registry.json')),
    'MCP Dockerfile must package src/mcp/canonical-tool-registry.json',
  );
});

const mcpDockerfile = readFileSync(new URL('../Dockerfile.mcp', import.meta.url), 'utf8');
const mcpEntrypoints = ['index.js', 'http.js', 'stdio.js'];

function copiedMcpServerModules(text) {
  const copyLine = text.split(/\r?\n/).find((line) => /^COPY\s/.test(line) && line.includes('mcp-server/index.js'));
  assert.ok(copyLine, 'Dockerfile.mcp must copy the mcp-server modules in one COPY line');
  return new Set(
    copyLine
      .split(/\s+/)
      .slice(1, -1)
      .filter((entry) => entry.startsWith('mcp-server/'))
      .map((entry) => entry.slice('mcp-server/'.length)),
  );
}

function localImports(source) {
  return [...source.matchAll(/^\s*(?:import|export)\s[^;]*?\sfrom\s+['"](\.{1,2}\/[^'"]+)['"]/gm)].map((match) => match[1]);
}

test('MCP Dockerfile copies every local module the runtime entrypoints import, transitively', () => {
  const copied = copiedMcpServerModules(mcpDockerfile);
  const queue = [...mcpEntrypoints];
  const seen = new Set();
  const missing = [];
  while (queue.length > 0) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    const source = readFileSync(new URL(name, import.meta.url), 'utf8');
    for (const specifier of localImports(source)) {
      // Repo-root files such as ../src/mcp/canonical-tool-registry.json are covered by their own COPY line test above.
      if (specifier.startsWith('../')) continue;
      const target = specifier.replace(/^\.\//, '');
      if (!copied.has(target)) missing.push(`${name} imports ${target}, which Dockerfile.mcp does not copy`);
      else queue.push(target);
    }
  }
  assert.deepEqual(missing, []);
});
