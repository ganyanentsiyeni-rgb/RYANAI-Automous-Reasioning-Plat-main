import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateFirebaseAndroidConfig } from '../validate-firebase-android-config.mjs';

const deploy = readFileSync(".github/workflows/deploy-platforms.yml", "utf8");
const mobile = readFileSync(".github/workflows/mobile-app.yml", "utf8");
const phoneLinkAndroid = readFileSync(".github/workflows/phonelink-android.yml", "utf8");
const phoneLinkGradle = readFileSync("android/phonelink/build.gradle.kts", "utf8");
const phoneLinkWorkspace = readFileSync("src/pages/PhoneLinkWorkspace.tsx", "utf8");
const phoneLinkQr = readFileSync("src/lib/phoneLinkQr.ts", "utf8");
const phoneLinkEnv = readFileSync(".env.example", "utf8");
const phoneLinkProductionEnv = readFileSync(".env.production.example", "utf8");
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const ciCd = readFileSync(".github/workflows/ci-cd.yml", "utf8");
const requiredExternalStatuses = JSON.parse(readFileSync("scripts/ci/required-release-status-contexts.json", "utf8"));

function jobBlock(job) {
  const start = deploy.indexOf("\n  " + job + ":");
  assert.notEqual(start, -1, "missing job: " + job);
  const remainder = deploy.slice(start + 1);
  const nextTopLevelJob = remainder.match(/\n(?=  [A-Za-z0-9_-]+:\s*$)/m);
  return nextTopLevelJob ? remainder.slice(0, nextTopLevelJob.index) : remainder;
}

test("Push Deploy is an explicit manual action pinned to an exact main SHA", () => {
  assert.ok(deploy.includes("workflow_dispatch:"));
  assert.ok(deploy.includes("inputs.push_deploy == 'PUSH DEPLOY'"));
  assert.ok(deploy.includes("github.ref == 'refs/heads/main'"));
  assert.ok(deploy.includes("github.sha == inputs.commit_sha"));
  assert.ok(deploy.includes("Require exact current main SHA"));
});

test("the shared exact-SHA gate precedes the manifest and Netlify deployment", () => {
  assert.ok(deploy.includes("uses: ./.github/workflows/ci-cd.yml"));
  assert.ok(deploy.includes("gate:\n    name: Exact-SHA CI and security release gate\n    needs: ci_cd"));
  assert.ok(!deploy.slice(0, deploy.indexOf("\njobs:")).includes("packages: write"));
  const manifest = jobBlock("manifest");
  assert.ok(manifest.includes("contents: read"));
  assert.ok(!manifest.includes("packages: write"), "manifest storage does not publish packages; keep permissions least-privilege");
  assert.ok(manifest.includes("needs: gate"));
  assert.ok(manifest.includes("needs.gate.result == 'success'"));
  assert.ok(manifest.includes("needs.gate.outputs.sha"));
  assert.ok(deploy.includes('provider_order:["netlify"]'));
  const netlify = jobBlock("netlify");
  assert.ok(!netlify.includes("packages: write"));
  assert.ok(netlify.includes("needs: manifest"));
  assert.ok(netlify.includes("needs.manifest.result == 'success'"));
  assert.ok(netlify.includes("DEPLOY_SHA: \${{ needs.manifest.outputs.sha }}"));
  assert.ok(netlify.includes("NETLIFY_HEALTH_URL"));
  assert.ok(netlify.includes("https://api.netlify.com/api/v1/sites/$NETLIFY_SITE_ID"));
  assert.ok(netlify.includes("const approvedHost = 'ryanai.netlify.app'"));
  assert.ok(netlify.includes("healthHost !== approvedHost"));
  assert.ok(netlify.includes("netlify build"), "manual Netlify deploy must build the configured server and static output first");
  assert.ok(netlify.indexOf("netlify build") < netlify.indexOf("netlify deploy --prod"), "Netlify build must complete before the manual production upload");
});

test("Netlify is the only configured deployment job", () => {
  assert.ok(deploy.includes("\n  netlify:"));
  assert.deepEqual(requiredExternalStatuses, []);
});

test("CI runs the deployment workflow contract regression test", () => {
  assert.ok(ci.includes("deployment-workflow-contract.node-test.mjs"));
});

test("reusable CI/CD workflow validates the exact requested commit", () => {
  assert.ok(ciCd.includes("workflow_call:"));
  assert.ok(ciCd.includes("commit_sha:"));
  assert.ok(ciCd.includes("ref: ${{ inputs.commit_sha || github.sha }}"));
  assert.ok(ciCd.includes("SOURCE_SHA: ${{ inputs.commit_sha || github.sha }}"));
  assert.ok(ciCd.includes("git rev-parse HEAD"));
  assert.ok(ciCd.includes("npm run validate"));
});

test("Netlify wires all Comms channels while preserving the outbound owner-authorization gate", () => {
  const netlify = jobBlock("netlify");
  const example = readFileSync(".env.example", "utf8");
  const channelVariables = [
    "COMMUNICATIONS_ENABLED", "RYANAI_COMMS_TEST_AUTHORIZED", "RYANAI_OWNER_PHONE",
    "RYANAI_OWNER_AUTH_USER_ID", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN",
    "TWILIO_PHONE_NUMBER", "TWILIO_WHATSAPP_NUMBER", "TWILIO_VERIFY_SERVICE_SID",
    "TWILIO_WHATSAPP_WEBHOOK_URL", "TWILIO_SMS_WEBHOOK_URL", "TWILIO_VOICE_WEBHOOK_URL",
    "TWILIO_VOICE_ACTION_URL", "TWILIO_STATUS_CALLBACK_URL", "TWILIO_STATUS_WEBHOOK_URL",
  ];
  for (const name of channelVariables) {
    assert.ok(example.includes(name + "="), ".env.example must document " + name);
    assert.ok(netlify.includes(name), "Netlify runtime must receive " + name);
  }
  assert.ok(netlify.includes("COMMUNICATIONS_ENABLED: 'true'"), "Netlify must expose inbound Comms APIs");
  assert.ok(netlify.includes("RYANAI_COMMS_TEST_AUTHORIZED: 'false'"), "deployment must not silently authorize outbound messages");
  assert.ok(netlify.includes("https://ryanai.netlify.app/api/webhooks/twilio/whatsapp"));
  assert.ok(netlify.includes("https://ryanai.netlify.app/api/webhooks/twilio/sms"));
  assert.ok(netlify.includes("https://ryanai.netlify.app/api/webhooks/twilio/voice"));
  assert.ok(netlify.includes("https://ryanai.netlify.app/api/webhooks/twilio/voice/respond"));
  assert.ok(netlify.includes("TWILIO_STATUS_CALLBACK_URL: https://ryanai.netlify.app/api/webhooks/twilio/status"));
  assert.ok(netlify.includes("TWILIO_STATUS_WEBHOOK_URL: https://ryanai.netlify.app/api/webhooks/twilio/status"));
});

const firebaseAndroidFixture = {
  project_info: { project_id: 'ryanai-5f5fc', project_number: '840424993373' },
  client: [{
    client_info: {
      mobilesdk_app_id: '1:840424993373:android:0123456789abcdef',
      android_client_info: { package_name: 'co.ryanganyane.ryanai' },
    },
  }],
};

test("Firebase Android config validator accepts raw JSON, base64, and base64url", () => {
  const raw = JSON.stringify(firebaseAndroidFixture);
  assert.deepEqual(validateFirebaseAndroidConfig({ raw }), firebaseAndroidFixture);
  assert.deepEqual(validateFirebaseAndroidConfig({ encoded: Buffer.from(raw).toString('base64') }), firebaseAndroidFixture);
  assert.deepEqual(validateFirebaseAndroidConfig({ encoded: 'data:application/json;base64,' + Buffer.from(raw).toString('base64url') }), firebaseAndroidFixture);
});

test("Firebase Android config validator rejects wrong project, package, and missing config", () => {
  assert.throws(() => validateFirebaseAndroidConfig({ raw: JSON.stringify({ ...firebaseAndroidFixture, project_info: { ...firebaseAndroidFixture.project_info, project_id: 'wrong' } }) }), /project_id must be ryanai-5f5fc/);
  const wrongPackage = structuredClone(firebaseAndroidFixture);
  wrongPackage.client[0].client_info.android_client_info.package_name = 'wrong.package';
  assert.throws(() => validateFirebaseAndroidConfig({ raw: JSON.stringify(wrongPackage) }), /does not contain Android package/);
  assert.throws(() => validateFirebaseAndroidConfig({}), /No Firebase Android app configuration/);
});

test("Android workflow delegates Firebase validation to the tested script", () => {
  assert.ok(mobile.includes('node ../../scripts/validate-firebase-android-config.mjs'));
  assert.ok(!mobile.includes('const decodeBase64'), 'do not embed a second, YAML-escaped base64 decoder in the workflow');
  assert.ok(mobile.includes("JSON.stringify(config, null, 2) + '\\n'"),
    'the pull-request placeholder must end with a real newline');
  assert.ok(!mobile.includes("JSON.stringify(config, null, 2) + '\\\\n'"),
    'the pull-request placeholder must not write a literal backslash-n');
});

test("PhoneLink QR, API and Android APK share the canonical Netlify host", () => {
  const netlify = jobBlock("netlify");
  for (const source of [deploy, netlify, phoneLinkAndroid, phoneLinkGradle, phoneLinkProductionEnv]) {
    assert.ok(source.includes("ryanai.netlify.app"), "every PhoneLink surface must use the canonical Netlify hostname");
  }
  // .env.example is a names-only contract (scripts/validate-env-contract.ts rejects non-empty values),
  // so it declares the PhoneLink host keys blank and relies on the canonical default in code.
  assert.match(phoneLinkEnv, /^RYANAI_PHONE_LINK_HOST=$/m, ".env.example must declare RYANAI_PHONE_LINK_HOST blank");
  assert.match(phoneLinkEnv, /^VITE_RYANAI_PHONE_LINK_HOST=$/m, ".env.example must declare VITE_RYANAI_PHONE_LINK_HOST blank");
  // The web QR reads VITE_RYANAI_PHONE_LINK_HOST and falls back to the canonical default in phoneLinkQr.ts.
  assert.match(phoneLinkQr, /const DEFAULT_PHONE_LINK_HOST = 'ryanai\.netlify\.app';/,
    "the web QR default host must be the canonical Netlify hostname");
  // The production example must name a hostname only. buildPhoneLinkPairingUrl rejects paths.
  assert.match(phoneLinkProductionEnv, /^VITE_RYANAI_PHONE_LINK_HOST=ryanai\.netlify\.app$/m,
    "the production example must set VITE_RYANAI_PHONE_LINK_HOST to a hostname only, without a path");
  assert.ok(netlify.includes("RYANAI_PHONE_LINK_HOST: ryanai.netlify.app"));
  assert.ok(netlify.includes("VITE_RYANAI_PHONE_LINK_HOST: ryanai.netlify.app"));
  assert.ok(phoneLinkAndroid.includes("RYANAI_PHONE_LINK_HOST: ryanai.netlify.app"));
  assert.ok(phoneLinkGradle.includes('?: "ryanai.netlify.app"'));
  assert.ok(phoneLinkWorkspace.includes("buildPhoneLinkPairingUrl"));
  assert.ok(phoneLinkProductionEnv.includes("VITE_RYANAI_PHONE_LINK_HOST=ryanai.netlify.app"));
});
