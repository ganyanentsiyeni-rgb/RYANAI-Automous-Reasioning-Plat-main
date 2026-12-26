import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/mobile-app.yml', import.meta.url), 'utf8');
const mobileEnv = readFileSync(new URL('../apps/mobile/.env.example', import.meta.url), 'utf8');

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
const releaseUpload = step('Upload standalone RyanAI Android APK and checksum');
const firebaseConfig = step('Require and validate Firebase Android configuration');

assert.match(firebaseConfig, /if \[\[ "\$GITHUB_EVENT_NAME" != "pull_request" \]\]; then/s,
  'Trusted builds must take the strict Firebase validation path');
assert.match(firebaseConfig, /A trusted Android build cannot use placeholder Firebase configuration/,
  'Trusted builds must fail closed rather than silently compile with fake Firebase metadata');
assert.match(mobileEnv, /^EXPO_PUBLIC_RYANAI_API_URL=$/m,
  'The mobile environment template must expose the API variable consumed by PhoneLink');
assert.match(mobileEnv, /^EXPO_PUBLIC_RYANAI_WEB_URL=$/m,
  'The mobile environment template must expose the trusted shared web-shell URL');
assert.match(mobileEnv, /^EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$/m,
  'The mobile environment template must expose the public Supabase publishable key');
assert.doesNotMatch(mobileEnv, /^EXPO_PUBLIC_RYAN_API_URL=/m,
  'The obsolete API variable alias must not be presented as the supported mobile setting');
assert.match(workflow, /EXPO_PUBLIC_RYANAI_API_URL=\$\{health\.origin\\n/s,
  'The Android build must inject the API origin under the variable consumed by PhoneLink');

assert.match(firebaseConfig, /validate-firebase-android-config\\.mjs/,
  'Trusted builds must validate the actual Firebase Android client registration');

assert.equal((workflow.match(/\.github\/workflows\/desktop-build\.yml/g) ?? []).length, 2,
  'Android validation must also run when desktop installer workflow changes so both package families are checked on the same main SHA');
assert.match(workflow, /run: node \.\.\/\.\.\/scripts\/mobile-app-firebase-release-gate\.node-test\.mjs/,
  'Android release gate contract test must resolve from the apps/mobile working directory');
assert.match(debugBuild, /assembleDebug/,
  'An installable debug APK must be built independently of release credentials');
assert.match(debugVerify, /apksigner.*verify/s,
  'The debug APK must be signature-verified');
assert.match(debugVerify, /co\.ryanganyane\.ryanai/,
  'The debug APK must retain the canonical Android package identity');
assert.match(debugUpload, /ryanai-android-debug-apk-.*github\.sha/s,
  'The debug APK artifact must be pinned to the exact source SHA');
assert.match(debugUpload, /if-no-files-found: error/,
  'A missing debug APK must fail the build rather than silently pass');
assert.match(signing, /ANDROID_RELEASE_KEYSTORE_BASE64/);
assert.match(signing, /ANDROID_RELEASE_KEY_ALIAS/);
assert.doesNotMatch(signing, /keytool -genkeypair|openssl rand/,
  'Release signing must use a persistent key, never a throwaway CI key');
assert.match(releaseUpload, /steps\.firebase_config\.outputs\.available == 'true'.*steps\.release_signing\.outputs\.available == 'true'/s,
  'Release APK publication requires valid Firebase configuration and a persistent signing key');
assert.match(releaseUpload, /github\.event_name != 'pull_request'.*github\.event\.pull_request\.head\.repo\.full_name == github\.repository/s,
  'Release APK publication must retain the same-repository pull-request restriction');

console.log('Android debug and persistent release signing gates: PASS');
