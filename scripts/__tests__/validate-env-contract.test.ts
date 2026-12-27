import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseContractKeys } from '../validate-env-contract.js';

describe('names-only environment contract', () => {
  const originalEnv = { ...process.env };
  const dirs: string[] = [];

  afterEach(() => {
    process.env = { ...originalEnv };
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('accepts a names-only contract', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ryanai-env-contract-'));
    dirs.push(dir);
    const file = path.join(dir, '.env.example');
    fs.writeFileSync(file, 'DATABASE_URL=\nTWILIO_AUTH_TOKEN=\n');
    expect(parseContractKeys(file)).toEqual(['DATABASE_URL', 'TWILIO_AUTH_TOKEN']);
  });

  it('rejects populated values without exposing the value', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ryanai-env-contract-'));
    dirs.push(dir);
    const file = path.join(dir, '.env.example');
    const secret = 'super-secret-token-99999';
    fs.writeFileSync(file, `TWILIO_AUTH_TOKEN=${secret}\n`);
    try {
      parseContractKeys(file);
      throw new Error('Expected names-only contract validation to reject populated values.');
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      const message = (err as Error).message;
      expect(message).toContain('TWILIO_AUTH_TOKEN');
      expect(message).not.toContain(secret);
    }
  });

  it('rejects duplicate keys', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ryanai-env-contract-'));
    dirs.push(dir);
    const file = path.join(dir, '.env.example');
    fs.writeFileSync(file, 'DATABASE_URL=\nDATABASE_URL=\n');
    expect(() => parseContractKeys(file)).toThrow(/duplicate keys/);
  });
  it('documents every variable interpolated by the canonical Docker Compose file', () => {
    const contractPath = path.resolve(process.cwd(), '.env.example');
    const composePath = path.resolve(process.cwd(), 'docker-compose.yml');
    const keys = new Set(parseContractKeys(contractPath));
    const compose = fs.readFileSync(composePath, 'utf8');
    const references = [...compose.matchAll(/\$\{([A-Z][A-Z0-9_]*)/g)].map((match) => match[1]);
    const missing = [...new Set(references)].filter((key) => !keys.has(key));
    expect(missing).toEqual([]);
  });
  it('documents every provider verification workflow variable and secret', () => {
    const contractPath = path.resolve(process.cwd(), '.env.example');
    const workflowPath = path.resolve(process.cwd(), '.github/workflows/provider-verification.yml');
    const keys = new Set(parseContractKeys(contractPath));
    const workflow = fs.readFileSync(workflowPath, 'utf8');
    const references = [...workflow.matchAll(/\\$\\{\\{\\s*(?:vars|secrets)\\.([A-Z][A-Z0-9_]*)/g)].map((match) => match[1]);
    const missing = [...new Set(references)].filter((key) => !keys.has(key));
    expect(missing).toEqual([]);
  });

  it('documents every GitHub variable and secret referenced by the Netlify release workflow', () => {
    const contractPath = path.resolve(process.cwd(), '.env.example');
    const workflowPath = path.resolve(process.cwd(), '.github/workflows/deploy-platforms.yml');
    const keys = new Set(parseContractKeys(contractPath));
    const workflow = fs.readFileSync(workflowPath, 'utf8');
    const references = [...workflow.matchAll(/\\$\\{\\{\\s*(?:vars|secrets)\\.([A-Z][A-Z0-9_]*)/g)].map((match) => match[1]);
    const missing = [...new Set(references)].filter((key) => !keys.has(key));
    expect(missing).toEqual([]);
  });
});
