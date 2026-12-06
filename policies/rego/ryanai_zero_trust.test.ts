import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const policy = readFileSync(new URL('./ryanai_zero_trust.rego', import.meta.url), 'utf8');
const providers = readFileSync(new URL('../../config/providers/provider-certification-matrix.yaml', import.meta.url), 'utf8');
const identityRegistry = readFileSync(new URL('../../docs/security/WORKLOAD_IDENTITY_REGISTRY.md', import.meta.url), 'utf8');

describe('RyanAI provider certification and zero-trust policy contracts', () => {
  it('does not label uncertified providers production-approved', () => {
    for (const provider of ['nvidia', 'qwen', 'ollama', 'openai']) {
      const block = providers.match(new RegExp('^  ' + provider + ':\\n([\\s\\S]*?)(?=^  [a-z]+:|^brain_routing_matrix:)', 'm'))?.[1];
      expect(block, provider + ' provider block').toBeTruthy();
      expect(block).toContain('status: "PENDING_CERTIFICATION"');
      expect(block).not.toContain('status: "PRODUCTION_APPROVED"');
    }
    expect(providers).toContain('require_live_inference_certification: true');
    expect(providers).toContain('require_zdr_contract_evidence: true');
  });

  it('keeps one canonical certification status per provider', () => {
    for (const provider of ['nvidia', 'qwen', 'ollama', 'openai', 'gigachat']) {
      const block = providers.match(new RegExp('^  ' + provider + ':\\n([\\s\\S]*?)(?=^  [a-z]+:|^brain_routing_matrix:)', 'm'))?.[1] ?? '';
      expect(block.match(/^ {4}status:/gm) ?? [], provider + ' status keys').toHaveLength(1);
    }
  });

  it('declares all three brain roles with no automatic provider fallback', () => {
    const matrix = providers.split('brain_routing_matrix:\n')[1]?.split('production_activation_requirements:')[0] ?? '';
    for (const [role, authoritative] of [['primary', 'nvidia'], ['secondary', 'qwen']] as const) {
      const line = matrix.split('\n').find((entry) => entry.trimStart().startsWith(role + ':')) ?? '';
      expect(line).toContain('authoritative_provider: "' + authoritative + '"');
      expect(line).toContain('allowed_fallbacks: []');
      expect(line).toContain('NO_AUTOMATIC_PROVIDER_FALLBACK');
    }
    const logic = matrix.split('  logic:\n')[1]?.split('\nproduction_activation_requirements:')[0] ?? '';
    expect(logic).toContain('allowed_fallbacks: []');
    expect(logic).toContain('NO_FALLBACK_STRICT');
  });

  it('grants explicit least-privilege actions to every registered workload ID', () => {
    const workloadIds = [
      'gateway-api', 'orchestrator-core', 'inference-worker', 'comms-worker',
      'audit-worker', 'local-inference-daemon', 'hud-client', 'ci-provenance-runner',
    ];
    for (const id of workloadIds) {
      expect(identityRegistry).toContain('| ' + id + ' |');
      expect(policy).toContain('"' + id + '": {');
    }
    expect(policy).toContain('not input.action in allowed_workload_actions[input.workload_identity]');
    expect(policy).toContain('default allow := false');
  });

  it('requires an active identity and denies revoked or unknown identities', () => {
    expect(policy).toContain('not input.identity_status == "active"');
    expect(policy).toContain('input.identity_status == "active"');
    expect(policy).toContain('IDENTITY_VIOLATION: workload identity is not registered.');
    expect(policy).toContain('IDENTITY_VIOLATION: workload identity is not active.');
  });

  it('requires verified owner approval for each outbound communications action', () => {
    const actions = policy.match(/^sensitive_actions := \{([^}]+)\}/m)?.[1] ?? '';
    for (const action of ['send_whatsapp', 'send_sms', 'send_email']) {
      expect(actions).toContain('"' + action + '"');
    }
    expect(policy).toContain('input.action in sensitive_actions');
    expect(policy).toContain('not valid_hitl_approval');
    expect(policy).toContain('input.hitl_approval.verified == true');
    expect(policy).toContain('input.hitl_approval.approved == true');
    expect(policy).toContain('input.hitl_approval.subject_sha256 != ""');
  });

  it('keeps GigaChat blocked from staging and production', () => {
    expect(policy).toContain('input.provider == "gigachat"');
    expect(policy).toContain('input.environment in {"staging", "production"}');
  });
});
