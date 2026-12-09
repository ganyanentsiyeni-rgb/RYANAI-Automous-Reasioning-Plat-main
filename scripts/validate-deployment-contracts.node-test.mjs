import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('provider-neutral Docker and Netlify contract validator passes', () => {
  const result = spawnSync(process.execPath, ['scripts/validate-deployment-contracts.mjs'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Docker\/Netlify active contract validation: (\d+)\/\1 passed\./);
  assert.match(result.stdout, /Historical provider diagnostics \(non-blocking\): \d+\/\d+ match preserved snapshots\./);
  assert.match(result.stdout, /HISTORICAL \| (?:MATCH|DRIFT) \| (?:Render|Railway|Vercel|U2EB)/);
});
