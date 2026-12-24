import assert from 'node:assert/strict';
import { resolve } from 'node:path';

import { ScriptTarget } from 'typescript/ast';
import {
  createFileSystemLayer,
  createFileSystemWithLib,
} from 'typescript/fs';
import {
  API,
  formatDiagnosticsWithColorAndContext,
} from 'typescript/sync';

const userFile = resolve('src/user.ts');
const agentFile = resolve('src/agent.ts');

const userCode = [
  'export interface User {',
  '  id: number;',
  '  name: string;',
  '  email?: string;',
  '}',
].join('\n');

const originalAgentCode = [
  'import { User } from "./user";',
  '',
  'export function welcome(user: User): string {',
  '  return "Hello " + user.name;',
  '}',
].join('\n');

const invalidAgentCode = [
  'import { User } from "./user";',
  '',
  'export function welcome(user: User): string {',
  '  return "Hello " + user.email.toLowerCase();',
  '}',
].join('\n');

const correctedAgentCode = [
  'import { User } from "./user";',
  '',
  'export function welcome(user: User): string {',
  '  return "Hello " + (user.email?.toLowerCase() ?? user.name);',
  '}',
].join('\n');

using api = new API();

using originalSnapshot = api.createSnapshot({
  fileSystem: createFileSystemWithLib([
    [userFile, userCode],
    [agentFile, originalAgentCode],
  ]),
  createPrograms: [{
    rootFiles: [agentFile],
    compilerOptions: {
      strict: true,
      noEmit: true,
      target: ScriptTarget.ES2022,
    },
  }],
});

using originalProgram = originalSnapshot.operation.createdPrograms[0];
assert.ok(originalProgram, 'Original TypeScript program must be created.');
const originalDiagnostics = originalProgram.getSemanticDiagnostics();
assert.equal(originalDiagnostics.length, 0, 'Baseline must have zero semantic diagnostics.');

using invalidSnapshot = originalSnapshot.update({
  fileSystem: createFileSystemLayer([[agentFile, invalidAgentCode]]),
  ensurePrograms: [originalProgram.id],
});

using invalidProgram = invalidSnapshot.getProgram(originalProgram.id);
assert.ok(invalidProgram, 'Invalid speculative program must be available.');
const invalidDiagnostics = invalidProgram.getSemanticDiagnostics();
assert.ok(invalidDiagnostics.length > 0, 'Unsafe optional-property access must be rejected.');

console.log('\n--- INVALID SPECULATIVE PROPOSAL ---');
console.log(formatDiagnosticsWithColorAndContext(invalidDiagnostics, api));
console.log('SCVE_RESULT=REJECTED');

using correctedSnapshot = originalSnapshot.update({
  fileSystem: createFileSystemLayer([[agentFile, correctedAgentCode]]),
  ensurePrograms: [originalProgram.id],
});

using correctedProgram = correctedSnapshot.getProgram(originalProgram.id);
assert.ok(correctedProgram, 'Corrected speculative program must be available.');
const correctedDiagnostics = correctedProgram.getSemanticDiagnostics();

if (correctedDiagnostics.length > 0) {
  console.error(formatDiagnosticsWithColorAndContext(correctedDiagnostics, api));
}
assert.equal(correctedDiagnostics.length, 0, 'Corrected proposal must have zero semantic diagnostics.');
assert.equal(
  originalProgram.getSemanticDiagnostics().length,
  0,
  'Speculative validation must not mutate the original program.',
);

console.log('\nSCVE_RESULT=CORRECTED_PASS');
console.log('SCVE_RESULT=ORIGINAL_SNAPSHOT_PRESERVED');
console.log('SCVE_VALIDATION=PASS');
