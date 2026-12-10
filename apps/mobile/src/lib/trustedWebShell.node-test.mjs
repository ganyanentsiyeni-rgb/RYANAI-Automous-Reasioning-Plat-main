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
vm.runInNewContext(javascript, { exports, URL, URLSearchParams, JSON, Object, process: { env: {} } });
const api = exports;

test("accepts an explicitly configured HTTPS web application origin", () => {
  assert.equal(api.resolveTrustedWebShell("https://ryanai.example/app").origin, "https://ryanai.example");
});
test("rejects missing, HTTP, credential-bearing, loopback and placeholder origins", () => {
  const credentialUrl = ["https://", "user", ":", "pass", "@ryanai.example"].join("");
  for (const url of ["", "http://ryanai.example", credentialUrl, "https://localhost", "https://ci.invalid"]) {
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
  assert.equal(api.parseRyanAINativeBridgeMessage(" " + valid), null);
  assert.equal(api.parseRyanAINativeBridgeMessage(JSON.stringify(JSON.parse(valid), null, 2)), null);
  assert.equal(
    api.parseRyanAINativeBridgeMessage(JSON.stringify({ type: "ready", version: 1, channel: "ryanai-native" })),
    null,
  );
  assert.equal(api.parseRyanAINativeBridgeMessage("x".repeat(4097)), null);
});

test("accepts only the exact allowlisted PhoneLink scan request schema", () => {
  const request = { channel: "ryanai-native", version: 1, type: "phonelink.scan.request", requestId: "request_12345678" };
  assert.deepEqual(JSON.parse(JSON.stringify(api.parseRyanAINativeBridgeMessage(JSON.stringify(request)))), request);
  assert.equal(api.parseRyanAINativeBridgeMessage(JSON.stringify({ ...request, camera: true })), null);
  assert.equal(api.parseRyanAINativeBridgeMessage(JSON.stringify({ ...request, requestId: "short" })), null);
});

test("accepts a bounded one-time pairing exchange and rejects malformed credentials", () => {
  const message = {
    channel: "ryanai-native", version: 1, type: "phonelink.pair.complete",
    requestId: "request_12345678", deviceId: "123e4567-e89b-42d3-a456-426614174000",
    exchangeCode: "AbCdEf0123456789_-AbCdEf0123456789",
  };
  assert.deepEqual(JSON.parse(JSON.stringify(api.parseRyanAINativeBridgeMessage(JSON.stringify(message)))), message);
  assert.equal(api.parseRyanAINativeBridgeMessage(JSON.stringify({ ...message, exchangeCode: "access-token" })), null);
  assert.equal(api.parseRyanAINativeBridgeMessage(JSON.stringify({ ...message, deviceId: "not-a-device-id" })), null);
});

test("accepts PhoneLink QR codes from the trusted web origin, not the API origin", () => {
  const code = "AbCdEf0123456789_-AbCd";
  assert.equal(
    api.parseTrustedPhoneLinkPairingCode(`https://ryanai.example/#/p?code=${code}`, "https://ryanai.example"),
    code,
  );
  assert.equal(
    api.parseTrustedPhoneLinkPairingCode(`https://api.example/#/p?code=${code}`, "https://ryanai.example"),
    null,
  );
});

test("rejects untrusted, insecure, credential-bearing and malformed PhoneLink QR codes", () => {
  const code = "AbCdEf0123456789_-AbCd";
  for (const url of [
    `http://ryanai.example/#/p?code=${code}`,
    ["https://", "user", ":", "pass", "@ryanai.example/#/p?code=", code].join(""),
    `https://user:pass@ryanai.example/#/p?code=${code}`,
    `https://evil.example/#/p?code=${code}`,
    "https://ryanai.example/#/p?code=short",
    "not a URL",
  ]) {
    assert.equal(api.parseTrustedPhoneLinkPairingCode(url, "https://ryanai.example"), null, url);
  }
});
