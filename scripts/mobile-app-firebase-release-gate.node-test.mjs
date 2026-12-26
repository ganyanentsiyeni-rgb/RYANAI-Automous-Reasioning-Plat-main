import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/mobile-app.yml', import.meta.url), 'utf8');
const mobileEnv = readFileSync(new URL('../apps/mobile/.env.example', import.meta.url), 'utf8');
const mobileApiClient = readFileSync(new URL('../src/services/mobileApiClient.ts', import.meta.url), 'utf8');
const mobileApiClientTests = readFileSync(new URL('../src/services/mobileApiClient.test.ts', import.meta.url), 'utf8');
const mobileEnvExample = readFileSync(new URL('../apps/mobile/.env.example', import.meta.url), 'utf8');
const installationGuide = readFileSync(new URL('../docs/INSTALLATION.md', import.meta.url), 'utf8');
const mobileTsConfig = JSON.parse(readFileSync(new URL('../apps/mobile/tsconfig.json', import.meta.url), 'utf8'));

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
assert.equal(mobileTsConfig.compilerOptions.moduleResolution, 'bundler',
  'React Native declarations must resolve using the package export map');
assert.equal(mobileTsConfig.compilerOptions.paths?.['react-native'], undefined,
  'The mobile TypeScript config must not override React Native package type resolution with a hard-coded path');

assert.match(mobileApiClient, /process\.env\.EXPO_PUBLIC_RYANAI_API_URL/,
  'The shared Agent Console API client must consume the canonical RyanAI mobile API variable');
assert.doesNotMatch(mobileApiClient, /EXPO_PUBLIC_RYAN_API_URL/,
  'The obsolete mobile API variable must not remain in the shared API client');
assert.match(mobileApiClientTests, /EXPO_PUBLIC_RYANAI_API_URL/,
  'The shared Agent Console API tests must exercise the canonical mobile API variable');
assert.doesNotMatch(mobileApiClientTests, /EXPO_PUBLIC_RYAN_API_URL/,
  'The shared Agent Console API tests must not rely on the obsolete variable');
assert.match(mobileEnvExample, /^EXPO_PUBLIC_RYANAI_API_URL=$/m,
  'The mobile environment template must declare the canonical API variable');
assert.doesNotMatch(mobileEnvExample, /EXPO_PUBLIC_RYAN_API_URL/,
  'The mobile environment template must not advertise the obsolete API variable');
assert.match(installationGuide, /EXPO_PUBLIC_RYANAI_API_URL/,
  'The installation guide must document the canonical mobile API variable');
assert.doesNotMatch(installationGuide, /EXPO_PUBLIC_RYAN_API_URL/,
  'The installation guide must not document the obsolete mobile API variable');
assert.match(workflow, /EXPO_PUBLIC_RYANAI_API_URL=\$\{health\.origin\}/,
  'The Android build must inject the canonical API origin');
assert.doesNotMatch(workflow, /EXPO_PUBLIC_RYAN_API_URL=/,
  'The Android build must not inject the obsolete API alias');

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
