import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'yaml';

// Guards two drift classes seen in RyanAI CI:
//  1. Every MongoDB reference in workflows, compose files and Dockerfiles must use the tag
//     pinned by the mongodb stage of Dockerfile.database.
//  2. A JSON object must not repeat a key. JSON.parse silently keeps the last duplicate, which
//     let a duplicate devDependency reach main. The YAML parser, which parses JSON too, reports it.

const rootPath = fileURLToPath(new URL('../../', import.meta.url));

async function readRepo(relative) {
  return readFile(new URL(relative, new URL('../../', import.meta.url)), 'utf8');
}

function trackedFiles() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: rootPath, encoding: 'utf8' }).split('\0').filter(Boolean);
}

function classify(file) {
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(file)) return 'yaml';
  if (/(^|\/)docker-compose[^/]*\.ya?ml$/.test(file)) return 'yaml';
  if (/(^|\/)Dockerfile[^/]*$/.test(file) && !/\.md$/i.test(file)) return 'dockerfile';
  return null;
}

// Returns the tag of an official `mongo` image reference, or null when the reference has none.
// Registry prefixes and digests are ignored; any other image name is not a MongoDB reference.
function mongoTag(reference) {
  const withoutDigest = reference.split('@')[0];
  const nameAndTag = withoutDigest.slice(withoutDigest.lastIndexOf('/') + 1);
  const colon = nameAndTag.indexOf(':');
  return colon === -1 ? null : nameAndTag.slice(colon + 1);
}

function isMongoReference(reference) {
  const withoutDigest = reference.split('@')[0];
  const nameAndTag = withoutDigest.slice(withoutDigest.lastIndexOf('/') + 1);
  const colon = nameAndTag.indexOf(':');
  return (colon === -1 ? nameAndTag : nameAndTag.slice(0, colon)) === 'mongo';
}

// Every `image:` value in a YAML document that names the mongo image.
function mongoImagesInYaml(file, text) {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) throw new Error(`${file} does not parse as YAML: ${doc.errors[0].message}`);
  const found = [];
  const walk = (node) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (key === 'image' && typeof value === 'string' && isMongoReference(value)) found.push(value);
        walk(value);
      }
    }
  };
  walk(doc.toJS());
  return found;
}

// Every FROM stage in a Dockerfile whose image is the mongo image. Comments are dropped and
// backslash continuations are joined, so flags such as --platform are skipped, not read as images.
function mongoFromInstructions(text) {
  const logical = [];
  let buffer = '';
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*#/.test(raw)) continue;
    const line = raw.replace(/\s+$/, '');
    if (line.endsWith('\\')) {
      buffer += `${line.slice(0, -1)} `;
      continue;
    }
    logical.push(buffer + line);
    buffer = '';
  }
  if (buffer) logical.push(buffer);

  const stages = [];
  for (const instruction of logical) {
    const tokens = instruction.trim().split(/\s+/);
    if (tokens[0] === undefined || tokens[0].toUpperCase() !== 'FROM') continue;
    const image = tokens.slice(1).find((token) => !token.startsWith('--'));
    if (!image || !isMongoReference(image)) continue;
    const asIndex = tokens.findIndex((token, index) => index > 0 && token.toUpperCase() === 'AS');
    const alias = asIndex === -1 ? null : tokens[asIndex + 1] ?? null;
    stages.push({ image, alias });
  }
  return stages;
}

async function canonicalTag() {
  const stages = mongoFromInstructions(await readRepo('Dockerfile.database'));
  const pin = stages.find((stage) => stage.alias === 'mongodb');
  assert.ok(pin, 'Dockerfile.database must declare a mongodb stage');
  const tag = mongoTag(pin.image);
  assert.ok(tag, 'the canonical MongoDB pin must carry an explicit tag');
  return tag;
}

test('the canonical MongoDB pin is the mongodb stage of Dockerfile.database', async () => {
  assert.equal(await canonicalTag(), '9.0');
});

test('every MongoDB reference in workflows, compose files and Dockerfiles uses the canonical tag', async () => {
  const canonical = await canonicalTag();
  const mismatches = [];
  let references = 0;
  for (const file of trackedFiles()) {
    const kind = classify(file);
    if (!kind) continue;
    const text = await readRepo(file);
    const images = kind === 'dockerfile'
      ? mongoFromInstructions(text).map((stage) => stage.image)
      : mongoImagesInYaml(file, text);
    for (const image of images) {
      references += 1;
      if (mongoTag(image) !== canonical) mismatches.push(`${file}: ${image}`);
    }
  }
  // The scanner must see the known references, so a parser that silently finds nothing fails here.
  assert.ok(references >= 3, `scanner must see the known MongoDB references; it saw ${references}`);
  assert.deepEqual(mismatches, [], `every MongoDB reference must use mongo:${canonical}`);
});

test('MongoDB references are read from YAML image keys and Dockerfile FROM instructions only', () => {
  assert.deepEqual(mongoImagesInYaml('x.yml', 'jobs:\n  a:\n    services:\n      db:\n        image: mongo:8.0\n'), ['mongo:8.0']);
  assert.deepEqual(mongoImagesInYaml('x.yml', 'jobs:\n  a:\n    steps:\n      - run: echo mongo:8.0\n'), []);
  assert.deepEqual(mongoImagesInYaml('x.yml', 'services:\n  db:\n    image: mongo-express:1\n'), []);
  assert.deepEqual(mongoFromInstructions('FROM --platform=linux/amd64 mongo:8.0 AS db\n').map((s) => s.image), ['mongo:8.0']);
  assert.deepEqual(mongoFromInstructions('FROM \\\n  mongo:8.0 AS db\n').map((s) => s.image), ['mongo:8.0']);
  assert.deepEqual(mongoFromInstructions('# FROM mongo:8.0 AS db\n'), []);
  assert.deepEqual(mongoFromInstructions('FROM mongo AS db\n').map((s) => s.image), ['mongo']);
  assert.deepEqual(mongoFromInstructions('FROM docker.io/library/mongo:9.0 AS db\n').map((s) => s.image), ['docker.io/library/mongo:9.0']);
});

test('the tag comparison treats a missing or different tag as a mismatch', () => {
  assert.equal(mongoTag('mongo:8.0'), '8.0');
  assert.equal(mongoTag('docker.io/library/mongo:9.0'), '9.0');
  assert.equal(mongoTag('mongo'), null);
  assert.notEqual(mongoTag('mongo:8.0'), '9.0');
  assert.notEqual(mongoTag('mongo'), '9.0');
});

test('package.json contains no duplicate keys in any object', async () => {
  const doc = parseDocument(await readRepo('package.json'));
  assert.deepEqual(doc.errors.map((error) => error.message), [], 'package.json must not repeat a key');
});

test('the duplicate-key check reports a repeated key and accepts distinct keys', () => {
  assert.ok(parseDocument('{"devDependencies": {"a": "1", "a": "2"}}').errors.length > 0);
  assert.equal(parseDocument('{"devDependencies": {"a": "1", "b": "2"}}').errors.length, 0);
});
