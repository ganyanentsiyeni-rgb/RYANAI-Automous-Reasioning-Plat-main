import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedNetlifyHealthUrl } from "./benchmark-api-target.mjs";

test("allows only the canonical Netlify API health endpoint", () => {
  assert.equal(isAllowedNetlifyHealthUrl("https://ryanai.netlify.app/api/health"), true);
  assert.equal(isAllowedNetlifyHealthUrl("https://RYANAI.NETLIFY.APP/api/health/"), true);
});

test("rejects non-Netlify, non-HTTPS, credentialed and alternate-path targets", () => {
  for (const value of [
    "http://ryanai.netlify.app/api/health",
    "https://example.com/api/health",
    "https://ryanai.netlify.app.evil.example/api/health",
    "https://user:pass@ryanai.netlify.app/api/health",
    "https://ryanai.netlify.app:8443/api/health",
    "https://ryanai.netlify.app/api/health?token=x",
    "https://ryanai.netlify.app/api/health#fragment",
    "https://ryanai.netlify.app/",
    "not a url"
  ]) assert.equal(isAllowedNetlifyHealthUrl(value), false, value);
});
