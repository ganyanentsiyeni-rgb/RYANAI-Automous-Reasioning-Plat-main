import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const [
  netlifyToml, bootstrap, agentBackground, studioBackground,
  agentRecovery, studioRecovery, humanGateRecovery, phoneLinkRecovery, phoneLinkWorker, phoneLinkPrismaShim, serverTsconfig, phoneLinkMigration, humanGateResume, providerAdapters, packageJson,
] = await Promise.all([
  read('netlify.toml'),
  read('netlify/runtime-bootstrap.mjs'),
  read('netlify/functions/agent-run-background.mjs'),
  read('netlify/functions/studio-task-background.mjs'),
  read('netlify/functions/agent-run-recovery.mjs'),
  read('netlify/functions/studio-task-recovery.mjs'),
  read('netlify/functions/pa-human-gate-comms-recovery.mjs'),
  read('netlify/functions/phonelink-fcm-recovery.mjs'),
  read('src/server/phoneLink/fcmDeliveryWorker.ts'),
  read('src/server/lib/prisma.ts'),
  read('tsconfig.server.json').then(JSON.parse),
  read('supabase/migrations/20261226100000_phonelink_durable_fcm_delivery.sql'),
  read('src/server/comms/paHumanGateCommsResume.ts'),
  read('src/server/comms/governedProviderAdapters.ts'),
  read('package.json').then(JSON.parse),
]);

const workerEntrypoints = [
  ['agent-run-background', agentBackground],
  ['studio-task-background', studioBackground],
  ['agent-run-recovery', agentRecovery],
  ['studio-task-recovery', studioRecovery],
  ['pa-human-gate-comms-recovery', humanGateRecovery],
  ['phonelink-fcm-recovery', phoneLinkRecovery],
];

test('every Netlify worker entrypoint bootstraps the database contract before loading runtime modules', () => {
  for (const [name, source] of workerEntrypoints) {
    assert.match(source, /^import ['"]\.\.\/runtime-bootstrap\.mjs['"];?/m, name + ' must load the runtime bootstrap first');
    assert.match(source, /export const config = \{ (?:background: true|schedule: '\* \* \* \* \*') \}/, name + ' must retain its Netlify invocation mode');
  }
  assert.match(bootstrap, /RYANAI_NETLIFY_SERVER = 'true'/);
  assert.match(bootstrap, /RYANAI_DATABASE_MANIFEST_PATH = manifestPath/);
  assert.match(bootstrap, /existsSync/);
  assert.match(bootstrap, /resolve\(projectRoot, 'database\.yml'\)/);
  assert.match(bootstrap, /RYANAI_REPOSITORY_ROOT/);
  assert.doesNotMatch(workerEntrypoints.map(([, source]) => source).join('\n'), /process\.cwd\(\)/,
    'function handlers must not independently guess the repository root');
});

test('all five Netlify worker bundles include compiled runtime code and the database manifest', () => {
  for (const [name] of workerEntrypoints) {
    const section = netlifyToml.match(new RegExp('\\[functions\\."' + name + '"\\][\\s\\S]*?included_files\\s*=\\s*\\[([^\\]]+)\\]'));
    assert.ok(section, name + ' must declare included_files');
    assert.match(section[1], /"database\.yml"/, name + ' must include database.yml');
    assert.match(section[1], /"dist\/server\/\*\*"/, name + ' must include compiled server modules');
    assert.match(section[1], /"netlify\/runtime-bootstrap\.mjs"/, name + ' must include the bootstrap module');
  }
});

test('PA HumanGate Comms continuations use a scheduled Netlify worker and governed provider adapters', () => {
  assert.ok(humanGateRecovery.includes("export const config = { schedule: '* * * * *' }"));
  assert.ok(humanGateRecovery.includes('processOnePaHumanGateCommsContinuation'));
  assert.ok(humanGateRecovery.includes('sendGovernedCommsProvider'));
  assert.match(humanGateRecovery, /attachments:\s*input\.attachments/,
    'the scheduled worker must forward clean prepared attachment material to the provider adapter');
  assert.match(humanGateResume, /prepareApprovedAttachments\(/,
    'the resume service must use the owner-bound clean-scan preparation pipeline');
  assert.doesNotMatch(humanGateResume, /human_gate_comms_attachments_not_supported_by_worker/,
    'the stale blanket rejection must not block attachments after clean-scan preparation');
  assert.ok(humanGateRecovery.includes('../../dist/server/lib/prisma.js'));
  assert.ok(humanGateRecovery.includes('../../dist/server/server/comms/paHumanGateCommsResume.js'));
  assert.ok(humanGateRecovery.includes("RYANAI_NETLIFY_WORKERS_ENABLED !== 'true'"));
  assert.ok(humanGateRecovery.includes('prisma.$disconnect'));
  assert.ok(providerAdapters.includes('new Resend'));
  assert.ok(providerAdapters.includes('new HttpSmsProvider'));
  assert.ok(providerAdapters.includes('twilio('));
  assert.ok(providerAdapters.includes("payload.channel === 'whatsapp'"));
  assert.ok(providerAdapters.includes("payload.channel === 'voice'"));
  assert.ok(providerAdapters.includes('if (!isCommunicationsEnabled() || !isCommunicationsTestAuthorized())'));
  assert.match(providerAdapters, /const attachmentIds = payload\.attachmentIds \?\? \[\]/);
  assert.match(providerAdapters, /attachmentIds\.length && !input\.attachments/);
  assert.match(providerAdapters, /input\.attachments\?\.emailAttachments\?\.length !== attachmentIds\.length/);
  assert.match(providerAdapters, /input\.attachments\?\.mediaUrls\?\.length !== attachmentIds\.length/);
  const section = netlifyToml.match(/\[functions\."pa-human-gate-comms-recovery"\][\s\S]*?included_files\s*=\s*\[([^\n]+)\]/);
  assert.ok(section, 'PA HumanGate recovery must declare its Netlify bundle');
  assert.ok(section[1].includes('"dist/server/**"'));
  assert.match(section[1], /"database\.yml"/);
  assert.ok(section[1].includes('"netlify/runtime-bootstrap.mjs"'));
});

test('the Netlify server regression suite runs the worker-runtime contract', () => {
  assert.match(packageJson.scripts['test:netlify-server'], /netlify-functions-runtime-contract\.node-test\.mjs/);
});


test('PhoneLink FCM recovery is a disabled-by-default bounded Netlify worker with fenced retries', () => {
  assert.ok(phoneLinkRecovery.includes("export const config = { schedule: '* * * * *' }"));
  assert.ok(phoneLinkRecovery.includes("PHONELINK_FCM_WORKER_ENABLED !== 'true'"));
  assert.ok(phoneLinkRecovery.includes("PHONELINK_FCM_ENABLED !== 'true'"));
  assert.ok(phoneLinkRecovery.includes('processPhoneLinkPushDeliveryBatch(8)'));
  assert.ok(phoneLinkRecovery.includes("import('../../dist/server/server/phoneLink/fcmDeliveryWorker.js')"));
  assert.ok(phoneLinkRecovery.includes("import('../../dist/server/lib/prisma.js')"));
  assert.ok(phoneLinkWorker.includes("import { prisma } from '../lib/prisma.js'"));
  assert.ok(phoneLinkPrismaShim.includes("export { prisma } from '../../lib/prisma.js'"));
  assert.ok(serverTsconfig.files.includes('src/server/lib/prisma.ts'));
  assert.ok(serverTsconfig.files.includes('src/server/phoneLink/fcmDeliveryWorker.ts'));
  assert.ok(phoneLinkRecovery.includes('../../dist/server/server/phoneLink/fcmDeliveryWorker.js'));
  assert.ok(phoneLinkWorker.includes('LIMIT $2 FOR UPDATE OF pd SKIP LOCKED'));
  assert.ok(phoneLinkWorker.includes("status = 'sending'"));
  assert.ok(phoneLinkWorker.includes("status = 'skipped'"));
  assert.ok(phoneLinkWorker.includes("EVENT_EXPIRED"));
  assert.ok(phoneLinkWorker.includes("EVENT_NOT_PENDING"));
  assert.ok(phoneLinkWorker.includes("DEVICE_NOT_PAIRED"));
  assert.ok(phoneLinkWorker.includes("NOTIFICATIONS_DISABLED"));
  assert.ok(phoneLinkWorker.includes("FCM_NOT_REGISTERED"));
  assert.ok(phoneLinkWorker.includes("d.push_token_hash IS NOT NULL"));
  assert.ok(phoneLinkWorker.includes("const skipped = await prisma.$executeRawUnsafe"));
  assert.ok(phoneLinkWorker.includes("ELIGIBILITY_CHANGED"));
  assert.ok(phoneLinkWorker.includes("pd.lease_expires_at > NOW()"));
  assert.ok(phoneLinkWorker.includes("d.push_token_hash = $3"));
  assert.ok(phoneLinkWorker.includes('lease_token = $3::uuid'));
  assert.ok(phoneLinkWorker.includes('lease_expires_at <= NOW()'));
  assert.ok(phoneLinkWorker.includes('MAX_ATTEMPTS = 8'));
  assert.ok(phoneLinkMigration.includes("CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped'))"));
  assert.ok(phoneLinkMigration.includes("ELSE 'NO_VALID_REGISTRATION'"));
  assert.ok(phoneLinkMigration.includes("THEN 'LEGACY_RETRY'"));
  assert.ok(phoneLinkWorker.includes('Math.min(3600'));
  assert.ok(phoneLinkWorker.includes("code === 'UNREGISTERED'"));
  assert.ok(phoneLinkWorker.includes("status = 'sent'"));
  const section = netlifyToml.match(/\[functions\."phonelink-fcm-recovery"\][\s\S]*?included_files\s*=\s*\[([^\]]+)\]/);
  const section = netlifyToml.match(/\[functions\."phonelink-fcm-recovery"\][\s\S]*?included_files\s*=\s*\[([^\n]+)\]/);
  assert.ok(section, 'PhoneLink recovery must declare its Netlify bundle');
  assert.ok(section[1].includes('"dist/server/**"'));
  assert.ok(section[1].includes('"database.yml"'));
  assert.ok(section[1].includes('"netlify/runtime-bootstrap.mjs"'));
  assert.match(section[1], /"dist\/server\/\*\*"/);
  assert.match(section[1], /"database\.yml"/);
  assert.match(section[1], /"netlify\/runtime-bootstrap\.mjs"/);
});

test('the Netlify Server bundle includes the compiled Fastify API runtime', () => {
  const section = netlifyToml.match(/\[server\][\s\S]*?includedFiles\s*=\s*\[([^\n]+)\]/);
  assert.ok(section, 'Netlify Server must declare includedFiles');
  assert.ok(section[1].includes('"dist/server/**"'));
  assert.ok(section[1].includes('"database.yml"'));
  assert.ok(section[1].includes('"dist/index.html"'));
});
