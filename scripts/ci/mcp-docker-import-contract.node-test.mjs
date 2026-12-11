import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const dockerfiles = [
  "Dockerfile.mcp",
  "mcp-server/Dockerfile",
  "Dockerfile.api",
  "Dockerfile",
  "Dockerfile.ryanai_artifact",
];

test("every supported MCP image build copies and syntax-checks the complete HTTP runtime dependency pair", async () => {
  for (const path of dockerfiles) {
    const dockerfile = await readFile(new URL("../../" + path, import.meta.url), "utf8");
    for (const moduleName of ["http-lifecycle.js", "http-request-signal.js"]) {
      assert.ok(
        dockerfile.includes(moduleName),
        path + " must copy " + moduleName + " into its MCP runtime build context",
      );
      assert.ok(
        dockerfile.includes("node --check " + moduleName),
        path + " must syntax-check " + moduleName + " during image construction",
      );
    }
  }
});
