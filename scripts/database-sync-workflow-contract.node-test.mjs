import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';

const raw = await readFile(new URL('../.github/workflows/database-sync.yml', import.meta.url), 'utf8');
const workflow = parse(raw);
const jobs = workflow.jobs;
const steps = (job) => jobs[job].steps ?? [];
const runText = (job) => steps(job).map((step) => step.run ?? '').join('\n');
const stepIndex = (job, pattern) => steps(job).findIndex((step) => pattern.test(JSON.stringify(step)));
const lastStepIndex = (job, pattern) => {
  const matches = steps(job).map((step, index) => (pattern.test(JSON.stringify(step)) ? index : -1)).filter((index) => index >= 0);
  return matches.at(-1) ?? -1;
};

test('push trigger is limited to contract changes and never authorizes database writes', () => {
  assert.equal(workflow.on.pull_request, undefined);
  assert.deepEqual(workflow.on.push.branches, ['main']);
  for (const path of [
    '.github/workflows/database-sync.yml',
    'scripts/mongodb-index-migrations.mjs',
    'scripts/mongodb-index-migrations.node-test.mjs',
    'package.json',
    'package-lock.json',
  ]) assert.ok(workflow.on.push.paths.includes(path), path);
  assert.ok(!workflow.on.push.paths.includes('prisma/audiobook/**'));
  for (const job of Object.keys(jobs).filter((name) => name !== 'validate-contract')) {
    assert.doesNotMatch(jobs[job].if ?? '', /github\.event_name == 'push'/,
      job + ' must not apply database changes on a push');
  }
});

test('all staging and production database writes require manual dispatch with APPLY', () => {
  for (const [job, target] of [
    ['audiobook-staging', 'staging'],
    ['mongo-staging', 'staging'],
    ['audiobook-production', 'production'],
    ['mongo-production', 'production'],
  ]) {
    assert.ok(jobs[job].if.includes("github.event_name == 'workflow_dispatch'"), job);
    assert.ok(jobs[job].if.includes("inputs.target == '" + target + "'"), job);
    assert.doesNotMatch(jobs[job].if, /github\.event_name == 'push'/, job);
  }
  for (const job of ['audiobook-staging', 'mongo-staging']) {
    assert.ok(jobs[job].if.includes("inputs.confirmation == 'APPLY'"), job);
  }
  for (const job of ['audiobook-production', 'mongo-production']) {
    assert.match(runText(job), /CONFIRMATION.*APPLY|\$CONFIRMATION.*APPLY/s, job);
  }
});

test('production migration jobs use the protected production environment and exact-SHA gate', () => {
  for (const job of ['audiobook-production', 'mongo-production']) {
    assert.equal(jobs[job].environment, 'production-migrations');
    assert.match(runText(job), /CONFIRMATION.*APPLY|\$CONFIRMATION.*APPLY/s, job);
    assert.match(runText(job), /require-latest-exact-sha-checks\.mjs/, job);
    assert.match(runText(job), /refs\/heads\/main/, job);
    assert.match(runText(job), /MAIN_SHA/, job);
  }
});

test('staging migration jobs use the protected staging environment', () => {
  for (const job of ['audiobook-staging', 'mongo-staging']) {
    assert.equal(jobs[job].environment, 'database-staging');
    assert.match(runText(job), /require-latest-exact-sha-checks\.mjs/, job);
    assert.match(runText(job), /refs\/heads\/main/, job);
    assert.match(runText(job), /MAIN_SHA/, job);
  }
});

test('push-only validation cannot occupy the serialized non-cancelling migration queue', () => {
  assert.ok(workflow.concurrency.group.includes("github.event_name == 'workflow_dispatch'"));
  assert.ok(workflow.concurrency.group.includes('database-sync-write'));
  assert.ok(workflow.concurrency.group.includes('database-sync-validation-'));
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
  assert.equal(jobs['validate-contract'].if, "${{ github.event_name == 'push' }}");
  assert.ok(runText('validate-contract').includes('database-sync-workflow-contract.node-test.mjs'));
  assert.ok(runText('validate-contract').includes('mongodb-index-migrations.node-test.mjs'));
  assert.equal(jobs['validate-contract'].environment, undefined);
  assert.equal(jobs['validate-contract'].env, undefined);
});

test('MongoDB migration jobs are pinned to distinct staging and production Atlas hosts', () => {
  assert.equal(jobs['mongo-staging'].env.MONGODB_ALLOWED_HOSTS,
    'ryanaistagem0.wtztnax.mongodb.net,ac-6zv4rg4-shard-00-00.wtztnax.mongodb.net,ac-6zv4rg4-shard-00-01.wtztnax.mongodb.net,ac-6zv4rg4-shard-00-02.wtztnax.mongodb.net');
  assert.equal(jobs['mongo-production'].env.MONGODB_ALLOWED_HOSTS,
    'cluster0.oa1y4ob.mongodb.net,ac-zjcy7fx-shard-00-00.oa1y4ob.mongodb.net,ac-zjcy7fx-shard-00-01.oa1y4ob.mongodb.net,ac-zjcy7fx-shard-00-02.oa1y4ob.mongodb.net');
});

test('Neon audiobook migrations verify status after applying', () => {
  for (const job of ['audiobook-staging', 'audiobook-production']) {
    const migrate = stepIndex(job, /db:audiobook:migrate/);
    const verify = lastStepIndex(job, /db:audiobook:status/);
    assert.ok(migrate >= 0, job);
    assert.ok(verify > migrate, job + ' must verify status after migration');
    assert.match(steps(job)[verify].name, /Verify/, job);
  }
});

test('MongoDB staging checks exact-SHA CI before the explicit index apply step', () => {
  const checkout = stepIndex('mongo-staging', /actions\/checkout/);
  const checks = stepIndex('mongo-staging', /require-latest-exact-sha-checks\.mjs/);
  const apply = stepIndex('mongo-staging', /mongodb-index-migrations\.mjs --apply/);
  assert.ok(checkout >= 0 && checks > checkout && apply > checks);
  assert.match(runText('mongo-staging'), /seq 1 40/);
  assert.match(runText('mongo-staging'), /sleep 30/);
});

test('MongoDB production checks authorization and exact-SHA CI before the explicit index apply step', () => {
  const checkout = stepIndex('mongo-production', /actions\/checkout/);
  const authorize = stepIndex('mongo-production', /Authorize MongoDB production migration/);
  const checks = stepIndex('mongo-production', /require-latest-exact-sha-checks\.mjs/);
  const apply = stepIndex('mongo-production', /mongodb-index-migrations\.mjs --apply/);
  assert.ok(checkout >= 0 && authorize > checkout && checks > authorize && apply > checks);
  assert.match(runText('mongo-production'), /CONFIRMATION.*APPLY|\$CONFIRMATION.*APPLY/s);
});

test('MongoDB jobs run only the versioned index migration and never replicate documents', () => {
  for (const job of ['mongo-staging', 'mongo-production']) {
    assert.match(runText(job), /mongodb-index-migrations\.mjs --apply/, job);
    assert.doesNotMatch(runText(job), /insertMany|updateMany|deleteMany|dropDatabase|replaceOne|bulkWrite/i, job);
  }
});

test('no step interpolates a secret into a shell or script body', () => {
  for (const job of Object.keys(jobs)) {
    for (const step of steps(job)) {
      if (step.run) assert.doesNotMatch(step.run, /\$\{\{\s*secrets\./, job);
    }
  }
});

test('the workflow uses read-only GitHub permissions and every job has a timeout', () => {
  assert.deepEqual(workflow.permissions, { contents: 'read', checks: 'read' });
  for (const job of Object.keys(jobs)) assert.ok(jobs[job]['timeout-minutes'] > 0, job);
});

test('this workflow never touches the Supabase production URL; that gate stays in migrate-production.yml', async () => {
  assert.doesNotMatch(raw, /PRODUCTION_DATABASE_URL/);
  const migrateProduction = await readFile(new URL('../.github/workflows/migrate-production.yml', import.meta.url), 'utf8');
  assert.match(migrateProduction, /environment: production-migrations/);
  assert.match(migrateProduction, /confirmation/);
});

test('U2EB staging keeps the separately gated Netlify runtime-state migration pending', async () => {
  const supabaseWorkflow = await readFile(new URL('../.github/workflows/supabase-agent-run-staging.yml', import.meta.url), 'utf8');
  const parsedSupabaseWorkflow = parse(supabaseWorkflow);
  const stepsText = parsedSupabaseWorkflow.jobs['migrate-staging'].steps.map((step) => step.run ?? '').join('\n');
  assert.ok(stepsText.includes('20261209100000_netlify_runtime_state_store'));
  assert.ok(stepsText.includes('mv "$gated" "$hold/"'));
  assert.ok(stepsText.includes('trap restore_gated_migration EXIT'));
  assert.ok(stepsText.includes('npm run db:migrate'));
  assert.ok(stepsText.includes('node scripts/ci/verify-u2eb-staging-contract.mjs'));
  assert.ok(!stepsText.includes('npx prisma migrate status'));
  assert.ok(stepsText.includes('separate approval'));
});

test('Supabase staging uses a pinned supported CLI v3 release and waits for exact-SHA checks', async () => {
  const supabaseWorkflow = await readFile(new URL('../.github/workflows/supabase-agent-run-staging.yml', import.meta.url), 'utf8');
  assert.ok(supabaseWorkflow.includes('npm install --global supabase@3.6.0'));
  assert.ok(supabaseWorkflow.includes('for attempt in $(seq 1 40)'));
  assert.ok(supabaseWorkflow.includes('require-latest-exact-sha-checks.mjs'));
  assert.ok(supabaseWorkflow.includes('supabase db push --db-url "$DATABASE_URL" --include-all --yes'));
});
