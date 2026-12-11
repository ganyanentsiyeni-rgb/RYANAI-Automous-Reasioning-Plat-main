import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const retired = [
  { name: String.fromCharCode(82, 101, 110, 100, 101, 114), caseInsensitive: false },
  { name: String.fromCharCode(82, 97, 105, 108, 119, 97, 121), caseInsensitive: true },
  { name: String.fromCharCode(86, 101, 114, 99, 101, 108), caseInsensitive: true },
];

const patterns = retired.flatMap(({ name, caseInsensitive }) => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const flags = caseInsensitive ? 'gi' : 'g';
  return [
    { label: 'provider name', regex: new RegExp('\\b' + escaped + '\\b', flags) },
    { label: 'provider domain', regex: new RegExp(escaped.toLowerCase() + '\\.(?:com|app)', 'gi') },
    { label: 'provider environment prefix', regex: new RegExp(escaped.toUpperCase() + '_', 'g') },
    { label: 'provider config/deployment artifact', regex: new RegExp('(?:^|[\\/._-])' + escaped.toLowerCase() + '(?:[\\/._-]|$)', 'gi') },
  ];
});

test('current tracked source tree contains no retired hosting-provider references', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
    .split('\\0')
    .filter(Boolean);
  const findings = [];

  for (const file of files) {
    let content;
    try {
      const bytes = readFileSync(file);
      if (bytes.includes(0)) continue;
      content = bytes.toString('utf8');
    } catch {
      continue;
    }
    const lines = content.split(/\\r?\\n/);
    for (let index = 0; index < lines.length; index += 1) {
      for (const { label, regex } of patterns) {
        regex.lastIndex = 0;
        if (regex.test(lines[index])) {
          findings.push(file + ':' + (index + 1) + ' (' + label + ')');
          break;
        }
      }
    }
  }

  assert.deepEqual(findings, [], 'Retired hosting references remain in the current tree:\\n' + findings.join('\\n'));
});
