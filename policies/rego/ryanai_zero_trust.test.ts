import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const policy = readFileSync(new URL('./ryanai_zero_trust.rego', import.meta.url), 'utf8');
const providers = readFileSync(new URL('../../config/providers/provider-certification-matrix.yaml', import.meta.url), 'utf8');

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

  it('keeps authorization fail-closed', () => {
    expect(policy).toContain('default allow := false');
    expect(policy).toContain('count(deny) == 0');
  });

  it('keeps GigaChat blocked from staging and production', () => {
    expect(policy).toContain('input.provider == "gigachat"');
    expect(policy).toContain('input.environment in {"staging", "production"}');
  });
});
