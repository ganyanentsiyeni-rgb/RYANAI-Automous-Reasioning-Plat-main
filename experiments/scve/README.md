# RyanAI Speculative Code Validation Engine (SCVE) — prototype

**Status:** Isolated proof of concept. Not integrated into PA Agent, the coding-task queue, CI release gates, or production execution.

## Purpose

Demonstrate that RyanAI can validate proposed TypeScript changes against an in-memory speculative snapshot before a patch is applied to a real worktree.

The prototype covers three cases:

1. A valid baseline implementation produces zero semantic diagnostics.
2. A speculative implementation that dereferences an optional property is rejected.
3. A corrected speculative implementation passes while the original program remains unchanged.

## Runtime and dependency boundary

- Node.js 24 or newer.
- TypeScript 7.1.0, installed only in this experiment package.
- The root application's TypeScript dependency and lockfile are deliberately unchanged.
- No provider credentials, network access, database access, GitHub writes, or deployment permissions are used by the validator.

## Run

From the repository root:

\`\`\`sh
npm install --prefix experiments/scve --ignore-scripts --no-audit --no-fund
npm run --prefix experiments/scve validate
\`\`\`

Expected terminal markers:

\`\`\`text
SCVE_RESULT=REJECTED
SCVE_RESULT=CORRECTED_PASS
SCVE_RESULT=ORIGINAL_SNAPSHOT_PRESERVED
SCVE_VALIDATION=PASS
\`\`\`

The first result is an expected rejection test, not a failed run.

## Safety boundary

This package only constructs compiler snapshots in memory. It does not write speculative source to the repository. Passing semantic diagnostics is not proof of runtime correctness and does not authorize patch application.

The next integration phase must additionally bind every proposal to the original commit SHA, a canonical patch hash, an approval ID, and a trusted workspace identity. It must run relevant tests, lint, API contract checks, security checks, and build validation in the existing isolated sandbox.

## Compatibility caveats to resolve before integration

- Confirm the exact TypeScript 7.1 API surface and disposal behavior on the supported Node.js 24 runtime.
- Add and review a package-local lockfile with registry integrity hashes before making this a required CI dependency.
- Verify compiler options, path aliases, project references, module resolution, declaration files, and generated Prisma types against RyanAI's real application projects.
- Benchmark memory and CPU use on representative RyanAI workspaces.
- Decide how diagnostics are redacted before they are sent to an LLM.

## Explicit non-goals

- No root dependency upgrade.
- No automatic patch application, merge, or deployment.
- No production database changes or worker activation.
- No change to the Netlify-only release policy or human approval requirements.
