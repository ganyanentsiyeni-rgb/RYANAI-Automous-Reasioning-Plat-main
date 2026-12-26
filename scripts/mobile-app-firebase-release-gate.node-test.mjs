import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/mobile-app.yml', import.meta.url), 'utf8');

function step(name) {
  const marker = `      - name: ${name}\n`;
  const start = workflow.indexOf(marker);
  assert.notEqual(start, -1, `Missing workflow step: ${name}`);
  const next = workflow.indexOf('\n      - name:', start + marker.length);
  return workflow.slice(start, next === -1 ? workflow.length : next);
}

const debugBuild = step('Assemble installable Android debug APK');
const debugVerify = step('Verify Android debug APK identity and signature');
const debugUpload = step('Upload installable Android debug APK and checksum');
const signing = step('Sign and verify standalone APK with persistent release key');
const upload = step('Upload standalone RyanAI Android APK and checksum');

assert.match(workflow, /run: node \.\.\/\.\.\/scripts\/mobile-app-firebase-release-gate\.node-test\.mjs/,
  'Firebase release gate must resolve from the apps/mobile working directory');

assert.match(signing, /if: steps\.firebase_config\.outputs\.available == 'true'/,
  'APK signing must be disabled unless real Firebase Android configuration validated');
assert.match(upload, /if: steps\.firebase_config\.outputs\.available == 'true'/,
  'APK artifact publication must be disabled unless real Firebase Android configuration validated');
assert.match(upload, /github\.event_name != 'pull_request'.*github\.event\.pull_request\.head\.repo\.full_name == github\.repository/,
  'APK publication must retain the same-repository pull-request restriction');

console.log('Android debug and persistent release signing gates: PASS');
