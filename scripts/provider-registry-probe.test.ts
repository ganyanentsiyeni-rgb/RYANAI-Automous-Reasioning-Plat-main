import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('local provider registry probe CLI', () => {
  it('defaults to a network-free dry run and never prints credential values', () => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/provider-registry-probe.mjs', '--provider', 'ollama'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
        OLLAMA_MODEL_ALLOWLIST: 'qwen3:8b',
        NVIDIA_API_KEY: 'must-not-be-printed',
      },
    });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('"mode": "dry-run"');
    expect(result.stdout).toContain('"networkRequests": 0');
    expect(result.stdout).toContain('"databaseWrites": 0');
    expect(result.stdout).toContain('"providerId": "ollama"');
    expect(result.stdout).toContain('"endpointHost": "127.0.0.1"');
    expect(result.stdout).not.toContain('must-not-be-printed');
  });

  it('rejects unknown provider ids before making requests', () => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/provider-registry-probe.mjs', '--provider', 'unknown'], {
      encoding: 'utf8',
      env: process.env,
    });
    expect(result.status).toBe(2);
    expect(result.stdout + result.stderr).toContain('Unsupported provider id');
  });
});
