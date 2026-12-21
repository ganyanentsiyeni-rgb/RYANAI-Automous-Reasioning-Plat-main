import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { MongoClient } from 'mongodb';

// This test is intentionally limited to the disposable GitHub Actions MongoDB service.
// It never creates, validates, or writes any application collection.
assert.equal(process.env.CI, 'true', 'MongoDB contract fixture may run only in CI.');
assert.ok(process.env.MONGODB_URI, 'MONGODB_URI is required.');
const uri = new URL(process.env.MONGODB_URI);
assert.ok(['127.0.0.1', 'localhost', '::1'].includes(uri.hostname),
  'Refusing to run MongoDB fixture against a non-local host.');

const mongoRuntime = readFileSync(new URL('../src/server/mongoRuntime.ts', import.meta.url), 'utf8');
const launcher = readFileSync(new URL('../src/server/launcher.ts', import.meta.url), 'utf8');
assert.match(mongoRuntime, /validatorsReady:\s*false/);
assert.match(mongoRuntime, /applicationContractReady:\s*false/);
assert.match(mongoRuntime, /schemaReady:\s*false/);
assert.match(mongoRuntime, /validatorsReady:\s*false/);
assert.match(mongoRuntime, /applicationContractReady:\s*false/);
assert.match(mongoRuntime, /schemaReady:\s*false/);
assert.match(mongoRuntime, /coverage:\s*'connectivity-only-no-verified-collections'/);
assert.match(launcher, /mongoSchemaReady\s*=\s*mongoConnected\s*&&\s*mongoInspection\.schemaReady/);
assert.match(launcher, /documentsConnected:\s*mongoConnected/);
assert.match(launcher, /&&\s*mongoConnected\s*&&\s*Boolean\(mongoClient\)/);

const client = new MongoClient(process.env.MONGODB_URI, {
  serverSelectionTimeoutMS: 5000,
  connectTimeoutMS: 5000,
  maxPoolSize: 2,
});
const fixtureDatabase = 'ryanai_mongo_contract_fixture_' + randomUUID().replaceAll('-', '');
const collectionName = 'owner_bound_documents';
const ownerA = randomUUID();
const ownerB = randomUUID();
const runId = randomUUID();
const idempotencyKey = randomUUID();

function ownerScopedFilter(ownerId, filter = {}) {
  // The authenticated owner always wins over any caller-supplied owner field.
  return { ...filter, ownerId };
}

let connected = false;
let testError;

try {
  await client.connect();
  connected = true;
  const database = client.db(fixtureDatabase);
  await database.createCollection(collectionName, {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['ownerId', 'agentRunId', 'idempotencyKey', 'createdAt', 'fixture'],
        additionalProperties: false,
        properties: {
          _id: { bsonType: 'string' },
          ownerId: { bsonType: 'string', minLength: 1 },
          agentRunId: { bsonType: 'string', minLength: 1 },
          idempotencyKey: { bsonType: 'string', minLength: 1 },
          createdAt: { bsonType: 'date' },
          fixture: { enum: [true] },
        },
      },
    },
    validationLevel: 'strict',
    validationAction: 'error',
  });
  const collection = database.collection(collectionName);
  await collection.createIndex({ ownerId: 1, idempotencyKey: 1 }, {
    unique: true,
    name: 'fixture_owner_idempotency_unique',
  });

  const documentA = {
    _id: randomUUID(),
    ownerId: ownerA,
    agentRunId: runId,
    idempotencyKey,
    createdAt: new Date(),
    fixture: true,
  };
  await collection.insertOne(documentA);
  const documentB = {
    ...documentA,
    _id: randomUUID(),
    ownerId: ownerB,
    idempotencyKey: randomUUID(),
  };
  await collection.insertOne(documentB);

  // Required-field and BSON-type validation must reject malformed documents.
  await assert.rejects(
    collection.insertOne({ _id: randomUUID(), agentRunId: runId, idempotencyKey: randomUUID(), createdAt: new Date(), fixture: true }),
    (error) => error?.code === 121,
  );
  await assert.rejects(
    collection.insertOne({ ...documentA, _id: randomUUID(), ownerId: ownerA, idempotencyKey: randomUUID(), createdAt: 'not-a-date' }),
    (error) => error?.code === 121,
  );

  // Owner predicates are server-derived and cannot be overridden by untrusted filters.
  const ownerARead = await collection.findOne(
    ownerScopedFilter(ownerA, { _id: documentA._id }),
  );
  const crossOwnerRead = await collection.findOne(
    ownerScopedFilter(ownerA, { _id: documentB._id }),
  );
  assert.equal(ownerARead?.ownerId, ownerA);
  assert.equal(crossOwnerRead, null);

  // The unique owner+idempotency key makes a retry a duplicate, not a second write.
  await assert.rejects(
    collection.insertOne({ ...documentA, _id: randomUUID() }),
    (error) => error?.code === 11000,
  );
  assert.equal(await collection.countDocuments({ ownerId: ownerA, idempotencyKey }), 1);

  console.log(JSON.stringify({
    status: 'passed',
    fixture: 'isolated-disposable-database',
    checks: ['strict-bson-validator', 'required-owner', 'owner-scoped-read', 'cross-owner-denial', 'owner-idempotency-uniqueness'],
    productionCollectionsTouched: false,
    workerSchemaReadinessRemainsFailClosed: true,
  }));
} catch (error) {
  testError = error;
}

let cleanupError;
if (connected) {
  try {
    await client.db(fixtureDatabase).dropDatabase();
  } catch (error) {
    cleanupError = error;
  }
}

try {
  await client.close();
} catch (error) {
  cleanupError = cleanupError
    ? new AggregateError([cleanupError, error], 'MongoDB fixture cleanup failed.')
    : error;
}

if (testError && cleanupError) {
  throw new AggregateError([testError, cleanupError], 'MongoDB fixture test and cleanup both failed.');
}
if (testError) throw testError;
if (cleanupError) throw cleanupError;
