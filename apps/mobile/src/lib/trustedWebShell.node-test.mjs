import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const sourcePath = fileURLToPath(new URL("./trustedWebShell.ts", import.meta.url));
const source = readFileSync(sourcePath, "utf8");
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exports = {};
vm.runInNewContext(javascript, { exports, URL, JSON, Object, process: { env: {} } });
const api = exports;

test("accepts an explicitly configured HTTPS web application origin", () => {
  assert.equal(api.resolveTrustedWebShell("https://ryanai.example/app").origin, "https://ryanai.example");
});
test("rejects missing, HTTP, credential-bearing, loopback and placeholder origins", () => {
  for (const url of ["", "http://ryanai.example", "https://user:pass@ryanai.example", "https://localhost", "https://ci.invalid"]) {
    assert.equal(api.resolveTrustedWebShell(url), null, url);
  }
});
test("navigation is limited to the exact trusted HTTPS origin", () => {
  assert.equal(api.isTrustedWebShellNavigation("https://ryanai.example/dashboard", "https://ryanai.example"), true);
  assert.equal(api.isTrustedWebShellNavigation("https://evil.example/dashboard", "https://ryanai.example"), false);
  assert.equal(api.isTrustedWebShellNavigation("http://ryanai.example", "https://ryanai.example"), false);
});
test("bridge accepts only the versioned ready handshake with exact keys", () => {
  const valid = JSON.stringify({ channel: "ryanai-native", version: 1, type: "ready" });
  assert.deepEqual(JSON.parse(JSON.stringify(api.parseRyanAINativeBridgeMessage(valid))), { channel: "ryanai-native", version: 1, type: "ready" });
  assert.equal(api.parseRyanAINativeBridgeMessage(JSON.stringify({ channel: "ryanai-native", version: 1, type: "open-url", url: "https://evil.example" })), null);
  assert.equal(api.parseRyanAINativeBridgeMessage(valid + " "), null);
  assert.equal(api.parseRyanAINativeBridgeMessage("x".repeat(4097)), null);
});
