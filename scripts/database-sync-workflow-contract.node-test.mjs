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

test('no pull_request trigger; automatic push trigger is limited to the Mongo migration workflow and tests', () => {
  assert.equal(workflow.on.pull_request, undefined);
  assert.deepEqual(workflow.on.push.branches, ['main']);
  assert.ok(workflow.on.push.paths.includes('.github/workflows/database-sync.yml'));
  assert.ok(workflow.on.push.paths.includes('scripts/mongodb-index-migrations.mjs'));
  assert.ok(workflow.on.push.paths.includes('scripts/mongodb-index-migrations.node-test.mjs'));
  assert.ok(workflow.on.push.paths.includes('package.json'));
  assert.ok(workflow.on.push.paths.includes('package-lock.json'));
  assert.ok(!workflow.on.push.paths.includes('prisma/audiobook/**'));
});

test('production migrations require an explicit manual production dispatch and protected approval', () => {
  for (const job of ['audiobook-production', 'mongo-production']) {
    assert.match(jobs[job].if, /github\.event_name == 'workflow_dispatch' && inputs\.target == 'production'/, job);
    assert.doesNotMatch(jobs[job].if, /github\.event_name == 'push'/, job);
    assert.equal(jobs[job].environment, 'production-migrations');
test('production audiobook and MongoDB migrations are manual-only and protected', () => {
  for (const job of ['audiobook-production', 'mongo-production']) {
    assert.match(jobs[job].if, /github\.event_name == 'workflow_dispatch' && inputs\.target == 'production'/, job);
    assert.doesNotMatch(jobs[job].if, /github\.event_name == 'push'/, job);
    assert.match(runText(job), /CONFIRMATION.*APPLY|\$CONFIRMATION.*APPLY/s, job);
    assert.match(runText(job), /require-latest-exact-sha-checks\.mjs/, job);
  }
  assert.match(runText('mongo-production'), /mongodb-index-migrations\.mjs --apply/);
  assert.doesNotMatch(runText('mongo-production'), /insertMany|updateMany|deleteMany|dropDatabase|replaceOne|bulkWrite/i);
test('production audiobook migrations require an explicit manual production dispatch; Mongo production remains read-only ping', () => {
  assert.match(jobs['audiobook-production'].if, /github\.event_name == 'workflow_dispatch' && inputs\.target == 'production'/);
  assert.doesNotMatch(jobs['audiobook-production'].if, /github\.event_name == 'push'/);
  assert.match(jobs['mongo-production'].if, /github\.event_name == 'push'/);
  assert.match(jobs['mongo-production'].if, /github\.event_name == 'workflow_dispatch' && inputs\.target == 'production'/);
  assert.match(runText('mongo-production'), /command\(\{ ping: 1 \}\)/);
  assert.doesNotMatch(runText('mongo-production'), /insert|update|delete|drop|createIndex|replaceOne|bulkWrite/i);
});
test('production migration jobs require a manual production dispatch and never run on push', () => {
  for (const job of ['audiobook-production', 'mongo-production']) {
    assert.match(jobs[job].if, /github\.event_name == 'workflow_dispatch' && inputs\.target == 'production'/, job);
    assert.doesNotMatch(jobs[job].if, /github\.event_name == 'push'/, job);
  }
  assert.match(runText('mongo-production'), /CONFIRMATION.*APPLY|\$CONFIRMATION.*APPLY/s);
  assert.match(runText('mongo-production'), /require-latest-exact-sha-checks\.mjs/);
  const mongoAuthorize = stepIndex('mongo-production', /Authorize MongoDB production migration/);
  const mongoChecks = stepIndex('mongo-production', /require-latest-exact-sha-checks\.mjs/);
  const mongoApply = stepIndex('mongo-production', /mongodb-index-migrations\.mjs --apply/);
  assert.ok(mongoAuthorize >= 0 && mongoChecks > mongoAuthorize && mongoApply > mongoChecks);
});

test('all database syncs share one queue so staging and production never migrate at the same time', () => {
  assert.equal(workflow.concurrency.group, 'database-sync');
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
});

test('Neon staging is manual-only pending baseline approval; Mongo staging is gated on push or staging dispatch', () => {
  assert.match(jobs['audiobook-staging'].if, /github\.event_name == 'workflow_dispatch' && inputs\.target == 'staging' && inputs\.confirmation == 'APPLY'/);
  assert.doesNotMatch(jobs['audiobook-staging'].if, /github\.event_name == 'push'/);
  assert.match(jobs['mongo-staging'].if, /github\.event_name == 'push'/);
  assert.match(jobs['mongo-staging'].if, /inputs\.target == 'staging'/);
  assert.doesNotMatch(jobs['mongo-staging'].if, /production/);
});

test('production authorization: APPLY for manual runs; main ref, exact main SHA and required checks for every run, all before any migration', () => {
  const job = 'audiobook-production';
  const checkout = stepIndex(job, /actions\/checkout/);
  const authorize = stepIndex(job, /Authorize the production run/);
  const requiredChecks = stepIndex(job, /require-latest-exact-sha-checks\.mjs/);
  const migrate = stepIndex(job, /db:audiobook:migrate/);
  assert.ok(checkout >= 0 && authorize >= 0 && requiredChecks >= 0 && migrate >= 0);
  assert.ok(checkout < requiredChecks, 'checkout must precede the required-check script');
  assert.ok(authorize < requiredChecks && requiredChecks < migrate);
  assert.match(runText(job), /if \[\[ "\$EVENT_NAME" == "workflow_dispatch" \]\]; then/);
  assert.match(runText(job), /\[\[ "\$CONFIRMATION" == "APPLY" \]\]/);
  assert.match(runText(job), /\[\[ "\$GITHUB_REF" == "refs\/heads\/main" \]\]/);
  assert.match(runText(job), /\[\[ "\$GITHUB_SHA" == "\$MAIN_SHA" \]\]/);
});

test('the required-check wait is bounded, retries only pending states, and fails closed on anything else', () => {
  const text = runText('audiobook-production');
  assert.match(text, /seq 1 40/);
  assert.match(text, /sleep 30/);
  assert.match(text, /status=\(queued\|in_progress\|waiting\|requested\|pending\)\|: missing/);
  assert.match(text, /Required checks did not finish within 20 minutes/);
});

test('each stage uses its protected environment', () => {
  assert.equal(jobs['audiobook-staging'].environment, 'database-staging');
  assert.equal(jobs['mongo-staging'].environment, 'database-staging');
  assert.equal(jobs['audiobook-production'].environment, 'production-migrations');
  assert.equal(jobs['mongo-production'].environment, 'production-migrations');
});

test('MongoDB migration jobs pin staging and production to their distinct Atlas hosts', () => {
  assert.equal(jobs['mongo-staging'].env.MONGODB_ALLOWED_HOSTS, 'ryanaistagem0.wtztnax.mongodb.net,ac-6zv4rg4-shard-00-00.wtztnax.mongodb.net,ac-6zv4rg4-shard-00-01.wtztnax.mongodb.net,ac-6zv4rg4-shard-00-02.wtztnax.mongodb.net');
  assert.equal(jobs['mongo-production'].env.MONGODB_ALLOWED_HOSTS, 'cluster0.oa1y4ob.mongodb.net,ac-zjcy7fx-shard-00-00.oa1y4ob.mongodb.net,ac-zjcy7fx-shard-00-01.oa1y4ob.mongodb.net,ac-zjcy7fx-shard-00-02.oa1y4ob.mongodb.net');
});

test('audiobook migrations use prisma migrate deploy through the audiobook scripts and verify status afterwards', () => {
  for (const job of ['audiobook-staging', 'audiobook-production']) {
    const migrate = stepIndex(job, /db:audiobook:migrate/);
    const verify = lastStepIndex(job, /db:audiobook:status/);
    assert.ok(migrate >= 0, job);
    assert.ok(verify > migrate, `${job} must verify status after migrating`);
    assert.match(steps(job)[verify].name, /Verify/, job);
  }
});

test('Neon and MongoDB staging require exact-SHA CI and security checks before writes', () => {
  const audiobookCheckout = stepIndex('audiobook-staging', /actions\/checkout/);
  const audiobookChecks = stepIndex('audiobook-staging', /require-latest-exact-sha-checks\.mjs/);
  const audiobookApply = stepIndex('audiobook-staging', /db:audiobook:migrate/);
  assert.ok(audiobookCheckout >= 0 && audiobookChecks > audiobookCheckout && audiobookApply > audiobookChecks);
  assert.match(runText('audiobook-staging'), /GITHUB_REF.*refs\/heads\/main/);
  assert.match(runText('audiobook-staging'), /GITHUB_SHA.*MAIN_SHA/);
});
test('MongoDB staging requires exact-SHA CI and security checks before index writes', () => {
  const checkout = stepIndex('mongo-staging', /actions\/checkout/);
  const requiredChecks = stepIndex('mongo-staging', /require-latest-exact-sha-checks\.mjs/);
  const apply = stepIndex('mongo-staging', /mongodb-index-migrations\.mjs --apply/);
  assert.ok(checkout >= 0 && requiredChecks > checkout && apply > requiredChecks);
  assert.match(runText('mongo-staging'), /seq 1 40/);
  assert.match(runText('mongo-staging'), /sleep 30/);
});

test('MongoDB jobs apply only the versioned index migration and never replicate documents', () => {
  for (const job of ['mongo-staging', 'mongo-production']) {
    const text = runText(job);
    assert.match(text, /mongodb-index-migrations\.mjs --apply/, job);
    assert.doesNotMatch(text, /insertMany|updateMany|deleteMany|dropDatabase|replaceOne|bulkWrite/i, job);
  }
  assert.match(jobs['mongo-staging'].if, /github\.event_name == 'push'/);
  assert.match(jobs['mongo-production'].if, /workflow_dispatch/);
  assert.equal(jobs['mongo-staging'].environment, 'database-staging');
  assert.equal(jobs['mongo-production'].environment, 'production-migrations');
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
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
  for (const job of Object.keys(jobs)) {
    assert.ok(jobs[job]['timeout-minutes'] > 0, job);
  }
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
