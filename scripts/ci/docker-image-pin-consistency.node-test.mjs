import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

// Guards two drift classes seen in RyanAI CI:
//  1. The local MongoDB image pin in Dockerfile.database must be the only tag used
//     by any workflow service container or Dockerfile FROM for mongo.
//  2. package.json dependency sections must not repeat a key. JSON.parse silently
//     keeps the last duplicate, which let a duplicate devDependency reach main.

const root = new URL("../../", import.meta.url);

async function readRepo(relative) {
  return readFile(new URL(relative, root), "utf8");
}

function canonicalMongoTag(databaseDockerfile) {
  const match = databaseDockerfile.match(/^FROM\s+mongo:([^\s]+)\s+AS\s+mongodb\b/m);
  assert.ok(match, "Dockerfile.database must declare FROM mongo:<tag> AS mongodb");
  return match[1];
}

test("every mongo image reference matches the Dockerfile.database pin", async () => {
  const expected = canonicalMongoTag(await readRepo("Dockerfile.database"));

  const workflowDir = new URL(".github/workflows/", root);
  const workflowFiles = (await readdir(workflowDir)).filter((name) => /\.ya?ml$/.test(name));
  const mismatches = [];

  for (const name of workflowFiles) {
    const text = await readRepo(`.github/workflows/${name}`);
    for (const match of text.matchAll(/image:\s*["']?mongo:([^"'\s]+)/g)) {
      if (match[1] !== expected) {
        mismatches.push(`.github/workflows/${name}: mongo:${match[1]}`);
      }
    }
  }

  const dockerfiles = (await readdir(root)).filter((name) => /^Dockerfile/.test(name));
  for (const name of dockerfiles) {
    const text = await readRepo(name);
    for (const match of text.matchAll(/^FROM\s+mongo:([^\s]+)/gm)) {
      if (match[1] !== expected) {
        mismatches.push(`${name}: FROM mongo:${match[1]}`);
      }
    }
  }

  assert.deepEqual(
    mismatches,
    [],
    `mongo image references must all be mongo:${expected} (Dockerfile.database)`,
  );
});

test("package.json dependency sections contain no duplicate keys", async () => {
  const text = await readRepo("package.json");
  const sections = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
  const duplicates = [];

  for (const section of sections) {
    const start = text.search(new RegExp(`"${section}"\\s*:\\s*\\{`));
    if (start === -1) continue;
    const open = text.indexOf("{", start);
    let depth = 0;
    let end = open;
    for (let i = open; i < text.length; i += 1) {
      if (text[i] === "{") depth += 1;
      if (text[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    const body = text.slice(open + 1, end);
    const seen = new Set();
    for (const match of body.matchAll(/"([^"]+)"\s*:/g)) {
      if (seen.has(match[1])) duplicates.push(`${section}.${match[1]}`);
      seen.add(match[1]);
    }
  }

  assert.deepEqual(duplicates, [], "package.json must not repeat a dependency key");
});
