package ryanai.security.zerotrust

import rego.v1

default allow := false

sensitive_actions := {"outbound_external_comms", "send_whatsapp", "send_sms", "send_email", "production_db_migration", "credential_rotation", "release_promotion"}

# Capability grants use the workload IDs in docs/security/WORKLOAD_IDENTITY_REGISTRY.md.
# These are authorization contracts, not proof that the corresponding runtime identity exists.
allowed_workload_actions := {
  "gateway-api": {"authenticate_session", "verify_webhook", "evaluate_authorization", "dispatch_approved_job"},
  "orchestrator-core": {"manage_agent_run", "invoke_authorized_worker"},
  "inference-worker": {"invoke_provider", "emit_probe_telemetry"},
  "comms-worker": {"send_whatsapp", "send_sms", "send_email", "record_receipt"},
  "audit-worker": {"append_hash_chain", "verify_ledger"},
  "local-inference-daemon": {"serve_local_model"},
  "hud-client": {"user_session_operation", "request_approval"},
  "ci-provenance-runner": {"build", "test", "attest", "read_only_inspect"},
}

deny contains "SECURITY_VIOLATION: GigaChat is evaluation-only and blocked in staging/production." if {
  input.provider == "gigachat"
  input.environment in {"staging", "production"}
}
deny contains "PRIVACY_VIOLATION: GigaChat cannot receive PII." if {
  input.provider == "gigachat"
  input.contains_pii == true
}
deny contains "ROUTING_VIOLATION: Logic brain forbids provider substitution." if {
  input.brain == "logic"
  input.is_fallback == true
}
deny contains "IDENTITY_VIOLATION: workload identity is not registered." if {
  not input.workload_identity in object.keys(allowed_workload_actions)
}
deny contains "IDENTITY_VIOLATION: workload identity is not active." if {
  not input.identity_status == "active"
}
deny contains "CAPABILITY_VIOLATION: action is outside workload capability grants." if {
  input.workload_identity in object.keys(allowed_workload_actions)
  not input.action in allowed_workload_actions[input.workload_identity]
}
deny contains "HITL_REQUIRED: sensitive action lacks verified owner approval." if {
  input.action in sensitive_actions
  not valid_hitl_approval
}

# The approval service must cryptographically verify the signature before OPA evaluation.
# A non-empty signature string alone is not cryptographic proof.
valid_hitl_approval if {
  input.hitl_approval.verified == true
  input.hitl_approval.approved == true
  input.hitl_approval.approver_role == "PLATFORM_ARCHITECT"
  input.hitl_approval.approval_id != ""
  input.hitl_approval.subject_sha256 != ""
}

allow if {
  count(deny) == 0
  input.identity_status == "active"
  input.action in allowed_workload_actions[input.workload_identity]
}
