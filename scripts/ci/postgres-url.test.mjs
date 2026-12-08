import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

const script = new URL("./postgres-url.mjs", import.meta.url);

test("builds an encoded disposable PostgreSQL URL from environment values", () => {
  const result = spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    env: {
      ...process.env,
      POSTGRES_USER: "ryanai",
      POSTGRES_PASSWORD: "ci:password@only",
      POSTGRES_DATABASE: "ryanai_test",
      POSTGRES_HOST: "127.0.0.1",
      POSTGRES_PORT: "5432",
      POSTGRES_SCHEMA: "public",
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const url = new URL(result.stdout);
  assert.equal(url.protocol, "postgresql:");
  assert.equal(url.username, "ryanai");
  assert.equal(decodeURIComponent(url.password), "ci:password@only");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/ryanai_test");
  assert.equal(url.searchParams.get("schema"), "public");
});

test("fails closed when required connection fields are absent", () => {
  const env = { ...process.env };
  delete env.POSTGRES_USER;
  delete env.POSTGRES_PASSWORD;
  delete env.POSTGRES_DATABASE;
  const result = spawnSync(process.execPath, [script.pathname], { encoding: "utf8", env });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /POSTGRES_USER, POSTGRES_PASSWORD, and POSTGRES_DATABASE are required/);
});
