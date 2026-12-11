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

test('no pull_request trigger; push to main only for the audiobook path and this workflow', () => {
  assert.equal(workflow.on.pull_request, undefined);
  assert.deepEqual(workflow.on.push.branches, ['main']);
  assert.ok(workflow.on.push.paths.includes('prisma/audiobook/**'));
});

test('production audiobook migrations require an explicit manual production dispatch; Mongo production remains read-only ping', () => {
  assert.match(jobs['audiobook-production'].if, /github\\.event_name == 'workflow_dispatch' && inputs\\.target == 'production'/);
  assert.doesNotMatch(jobs['audiobook-production'].if, /github\\.event_name == 'push'/);
  assert.match(jobs['mongo-production'].if, /github\\.event_name == 'push'/);
  assert.match(jobs['mongo-production'].if, /github\\.event_name == 'workflow_dispatch' && inputs\\.target == 'production'/);
  assert.match(runText('mongo-production'), /command\\(\\{ ping: 1 \\}\\)/);
  assert.doesNotMatch(runText('mongo-production'), /insert|update|delete|drop|createIndex|replaceOne|bulkWrite/i);
});

test('all database syncs share one queue so staging and production never migrate at the same time', () => {
  assert.equal(workflow.concurrency.group, 'database-sync');
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
});

test('staging runs automatically on push to main and on a staging dispatch only', () => {
  for (const job of ['audiobook-staging', 'mongo-staging']) {
    assert.match(jobs[job].if, /github\.event_name == 'push'/, job);
    assert.match(jobs[job].if, /inputs\.target == 'staging'/, job);
    assert.doesNotMatch(jobs[job].if, /production/, job);
  }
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

test('audiobook migrations use prisma migrate deploy through the audiobook scripts and verify status afterwards', () => {
  for (const job of ['audiobook-staging', 'audiobook-production']) {
    const migrate = stepIndex(job, /db:audiobook:migrate/);
    const verify = lastStepIndex(job, /db:audiobook:status/);
    assert.ok(migrate >= 0, job);
    assert.ok(verify > migrate, `${job} must verify status after migrating`);
    assert.match(steps(job)[verify].name, /Verify/, job);
  }
});

test('Mongo jobs are ping-only and cannot write documents or indexes', () => {
  for (const job of ['mongo-staging', 'mongo-production']) {
    const text = runText(job);
    assert.match(text, /command\(\{ ping: 1 \}\)/, job);
    assert.doesNotMatch(text, /insert|update|delete|drop|createIndex|replaceOne|bulkWrite/i, job);
  }
});

test('no step interpolates a secret into a shell or script body', () => {
  for (const job of Object.keys(jobs)) {
    for (const step of steps(job)) {
      if (step.run) assert.doesNotMatch(step.run, /\$\{\{\s*secrets\./, job);
    }
  }
});

test('the workflow is read-only and every job has a timeout', () => {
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
