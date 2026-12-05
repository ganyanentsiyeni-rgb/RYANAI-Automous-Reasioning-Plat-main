package ryanai.security.zerotrust

import rego.v1

default allow := false

sensitive_actions := {"outbound_external_comms", "send_whatsapp", "send_sms", "send_email", "production_db_migration", "credential_rotation", "release_promotion"}
allowed_worker_actions := {
  "comms_worker": {"send_whatsapp", "send_sms", "send_email", "record_receipt"},
  "inference_worker": {"invoke_provider", "emit_probe_telemetry"},
  "audit_worker": {"append_hash_chain", "verify_ledger"},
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
  not input.workload_identity in object.keys(allowed_worker_actions)
}
deny contains "CAPABILITY_VIOLATION: action is outside workload capability grants." if {
  input.workload_identity in object.keys(allowed_worker_actions)
  not input.action in allowed_worker_actions[input.workload_identity]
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
  input.action in allowed_worker_actions[input.workload_identity]
}
