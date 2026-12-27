import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const exists = (path) => {
  try { return statSync(new URL('../' + path, import.meta.url)).isFile(); }
  catch { return false; }
};

test('Netlify is the only active production deployment provider', () => {
  const deploy = read('.github/workflows/deploy-platforms.yml');
  const config = read('netlify.toml');
  assert.match(deploy, /^name: Push Deploy - Netlify/m);
  assert.ok(deploy.includes("inputs.push_deploy == 'PUSH DEPLOY'"));
  assert.ok(deploy.includes('provider_order:["netlify"]'));
  assert.match(deploy, /^  netlify:/m);
  assert.ok(config.includes('command = "npm ci --legacy-peer-deps && npm run build:web && npm run build:server"'));
  assert.ok(config.includes('publish = "dist"'));
  assert.ok(config.includes('directory = "netlify/functions"'));
});

test('Netlify production, deploy-preview and branch-deploy contexts share the full-stack host contract', () => {
  const config = read('netlify.toml');
  for (const context of ['deploy-preview', 'branch-deploy', 'production']) {
    assert.ok(config.includes('[context.' + context + '.environment]'), 'missing Netlify ' + context + ' context');
    const start = config.indexOf('[context.' + context + '.environment]');
    const tail = config.slice(start).split('\n\n')[0];
    assert.ok(tail.includes('VITE_API_BASE_URL = "/api"'));
    assert.ok(tail.includes('VITE_COMMS_BASE_URL = "/api/comms"'));
    assert.ok(tail.includes('VITE_RYANAI_PHONE_LINK_HOST = "ryanai.netlify.app"'));
  }
  assert.ok(config.includes('VITE_APP_ENV = "preview"'));
  assert.ok(config.includes('VITE_APP_ENV = "production"'));
});

test('new release-control writes are restricted to Netlify while historical audit rows remain readable', () => {
  const migration = read('prisma/migrations/20261211190000_enforce_netlify_only_release_providers/migration.sql');
  const readiness = read('scripts/audit-deployment-readiness.mjs');
  assert.match(migration, /provider_order = ARRAY\['netlify'\]::TEXT\[\]\) NOT VALID/);
  assert.match(migration, /provider IN \('control-plane', 'netlify'\)\) NOT VALID/);
  assert.equal((migration.match(/\) NOT VALID;/g) ?? []).length, 3,
    'manifest, approval and evidence provider constraints must reject future legacy-provider writes');
  assert.equal((readiness.match(/name:\s*'[^']+'/g) ?? []).length, 1,
    'active deployment readiness must define exactly one hosting target');
  assert.match(readiness, /name: 'Netlify'/);
  assert.match(readiness, /sole-application-hosting-target/);
});

test('API and web Dockerfiles are CI/local-Compose validation targets, not Netlify deployment inputs', () => {
  const api = read('Dockerfile.api');
  const web = read('Dockerfile.web');
  const netlify = read('netlify.toml');
  const deploy = read('.github/workflows/deploy-platforms.yml');
  const docker = read('.github/workflows/docker.yml');
  const ciCd = read('.github/workflows/ci-cd.yml');

  assert.ok(api.includes('CI/local Compose validation only'));
  assert.match(api, /^FROM api-runtime AS api$/m);
  assert.ok(web.includes('CI/local Compose validation only'));
  assert.match(web, /^FROM nginx:alpine AS web$/m);
  assert.ok(web.includes('ARG VITE_APP_ENV="production"'));
  assert.ok(web.includes('RUN npm run build:web'));
  assert.ok(netlify.includes('npm run build:web && npm run build:server'));
  assert.ok(!netlify.includes('Dockerfile.api') && !netlify.includes('Dockerfile.web'));
  assert.ok(!deploy.includes('Dockerfile.api') && !deploy.includes('Dockerfile.web'));

  assert.ok(docker.includes('file: Dockerfile.api') && docker.includes('target: api'));
  assert.ok(docker.includes('file: Dockerfile.web') && docker.includes('target: web'));
  assert.ok(docker.includes('push: false'));
  assert.ok(docker.includes('Scan image for high and critical vulnerabilities'));
  assert.doesNotMatch(docker, /^  publish:/m);
  assert.doesNotMatch(docker, /push: true/);
  assert.doesNotMatch(ciCd, /workflow_dispatch:/);
  assert.doesNotMatch(ciCd, /push: true/);
  assert.equal(exists('.github/workflows/docker-publish.yml'), false);
  assert.equal(exists('.github/workflows/docker-publish.yml.disabled'), false);
  assert.match(docker, /push:\s*false/);
  assert.doesNotMatch(docker, /push:\s*true/);
  assert.equal(docker.includes(String.fromCharCode(92) + '${{'), false);
  assert.ok(docker.includes('name: Build and scan ${{ matrix.image }} (no publish)'));
  const dockerTargets = docker.split('\n')
    .filter((line) => line.trim().startsWith('- image:'))
    .map((line) => line.trim().slice('- image:'.length).trim());
  assert.ok(dockerTargets.includes('api'), 'Docker CI must validate the API image.');
  assert.ok(dockerTargets.includes('web'), 'Docker CI must validate the Web image.');
  assert.ok(dockerTargets.includes('postgres') && dockerTargets.includes('audiobook')
    && dockerTargets.includes('documents'),
  'Docker CI must validate all three database image targets.');
  assert.equal(new Set(dockerTargets).size, dockerTargets.length,
    'Docker CI image matrix must not contain duplicate targets.');
  assert.doesNotMatch(docker, /packages:\s*write|ghcr\.io|Log in to GitHub Container Registry/i);
  assert.match(docker, /Scan image for high and critical vulnerabilities/);
});

test('the reusable Netlify release validator cannot publish Docker images', () => {
  const workflow = read('.github/workflows/ci-cd.yml');
  assert.match(workflow, /^name: Validate RyanAI release candidate/m);
  assert.ok(workflow.includes('workflow_call:'));
  assert.doesNotMatch(workflow, /publish_images|packages:\s*write|ghcr\.io|push:\s*true|Build and publish container/i);
  assert.match(workflow, /npm run validate/);
});

test('the legacy manual GHCR publishing workflow is removed', () => {
  assert.equal(exists('.github/workflows/docker-publish.yml'), false,
    'the legacy manual GHCR publishing workflow must not be executable');
});

test('Android APK and Windows installer builds follow the Netlify release contract', () => {
  const mobile = read('.github/workflows/mobile-app.yml');
  const desktop = read('.github/workflows/desktop-build.yml');
  for (const path of ['Dockerfile.api', 'Dockerfile.web', 'netlify.toml', 'package.json', 'package-lock.json', 'src/**', 'app/**']) {
    assert.ok(mobile.includes('      - "' + path + '"'), 'Android APK workflow must run when ' + path + ' changes');
  }
  assert.ok(mobile.includes('NETLIFY_HEALTH_URL'));
  assert.ok(mobile.includes('Assemble standalone RyanAI Android release APK'));
  const releaseBuild = mobile.match(/- name: Assemble standalone RyanAI Android release APK[\s\S]*?(?=\n      - name:)/)?.[0] ?? '';
  assert.ok(releaseBuild.includes('assembleRelease'), 'Android distributable must use the release variant.');
  assert.ok(!releaseBuild.includes('assembleDebug'), 'the standalone release APK must not be assembled with the debug variant.');
  // The debug APK was removed from the distributable pipeline by
  // "fix(android): remove debug APK from distributable pipeline" (#2491).
  // This contract now enforces that decision instead of requiring the step.
  assert.ok(!mobile.includes('- name: Assemble installable Android debug APK') && !mobile.includes('assembleDebug'),
    'the distributable Android pipeline must not assemble a debug APK.');
  assert.ok(!mobile.includes('ryanai-android-debug-apk') && !mobile.includes('Upload installable Android debug APK'),
    'the distributable Android pipeline must not upload a debug APK artifact.');
  assert.ok(mobile.includes("assets/index.android.bundle"), 'release APK must contain the embedded React Native JavaScript bundle.');
  assert.ok(mobile.includes('apksigner" verify --verbose'), 'release APK signature must be verified.');
  assert.ok(mobile.includes('Upload standalone RyanAI Android APK and checksum'));
  const metro = read('apps/mobile/metro.config.js');
  assert.ok(metro.includes('config.watchFolders = [workspaceRoot]'));
  assert.ok(metro.includes('path.resolve(projectRoot, "../..")'));
  assert.ok(mobile.includes('      - "apps/mobile/**"'));

  assert.ok(desktop.includes('NETLIFY_HEALTH_URL'));
  assert.ok(desktop.includes('Build Tauri x86 installers'));
  assert.ok(desktop.includes('Build Tauri x64 installers'));
  assert.ok(desktop.includes('Upload x86 installers'));
  assert.ok(desktop.includes('Upload x64 installers'));
});

test('Android typecheck records react-native declaration resolution before it can fail', () => {
  const mobile = read('.github/workflows/mobile-app.yml');
  const diagnostic = mobile.indexOf('- name: Diagnose React Native type declarations');
  const typecheck = mobile.indexOf('- name: TypeScript validation');
  assert.ok(diagnostic >= 0, 'Android workflow must include the react-native declaration diagnostic step');
  assert.ok(diagnostic < typecheck, 'the react-native declaration diagnostic must run before TypeScript validation');
  assert.ok(mobile.includes('npx tsc --noEmit --traceResolution'),
    'the diagnostic must trace how TypeScript resolves react-native');
});

test('Android native splash uses the canonical RyanAI logo through a verified PNG conversion', () => {
  const app = JSON.parse(read('apps/mobile/app.json'));
  const splash = app.expo.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen')[1];
  assert.equal(splash.image, './assets/ryanai_logo.png');
  assert.equal(splash.imageWidth, 280);
  assert.equal(splash.backgroundColor, '#0D0E15');
  assert.ok(splash.image.endsWith('.png'));

  const converter = read('scripts/prepare-mobile-splash.py');
  assert.ok(converter.includes('ryanai_logo.jpg'));
  assert.ok(converter.includes('ImageChops.difference'));
  assert.ok(converter.includes('decoded pixels verified identical'));

  const mobile = read('.github/workflows/mobile-app.yml');
  const conversion = mobile.indexOf('Generate native splash PNG from the canonical RyanAI logo');
  const exportBundle = mobile.indexOf('npx expo export --platform android');
  const prebuild = mobile.indexOf('npx expo prebuild --platform android --non-interactive');
  assert.ok(conversion >= 0 && exportBundle > conversion && prebuild > conversion,
    'the canonical logo conversion must run before Expo export and native prebuild');
});
