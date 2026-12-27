export type GenXDecision = 'ALLOW' | 'DENY' | 'REQUIRE_APPROVAL';
export type GenXAction = 'READ' | 'CREATE' | 'UPDATE' | 'DELETE' | 'EXECUTE' | 'NETWORK' | 'CREDENTIAL_ACCESS';

export interface GenXSecurityEvent {
  agentId: string;
  principal: string;
  toolName: string;
  action: GenXAction;
  target?: string;
  command?: string;
  environment?: 'development' | 'staging' | 'production';
  /** Trusted actor classification from API-verified identity or an internal worker; never from model/tool input. */
  actorType?: 'human' | 'agent' | 'service';
  /** Trusted route-only context: true only after requireOwner succeeds. */
  ownerAuthorized?: boolean;
  /** Internal worker-only context: true only after revalidating an approved AgentRun and its live lease. */
  approvedAgentRun?: boolean;
  /** True only after the owner has supplied the request-specific confirmation phrase. */
  ownerConfirmed?: boolean;
}

export interface GenXPolicyResult {
  decision: GenXDecision;
  ruleId: string;
  reason: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
}

const BLOCKED_TOOL_NAMES = new Set([
  'execute_shell_command', 'shell', 'terminal', 'raw_exec', 'run_command',
  'metasploit', 'msfconsole', 'msfvenom', 'sqlmap', 'hydra', 'medusa',
  'john', 'hashcat', 'aircrack-ng', 'bettercap', 'ettercap', 'responder',
  'masscan', 'nmap', 'crackmapexec', 'netexec', 'impacket', 'bloodhound',
  'mimikatz', 'lazagne', 'evil-winrm', 'empire',
]);

const SAFE_READ_ONLY_TOOLS = new Set([
  'system_diagnostics', 'read_workspace_file', 'query_stackoverflow_agents',
  'security_status', 'trivy_scan', 'clamav_scan', 'dependency_audit',
  'za_public_procurement_data',
  'mcp_tool_registry', 'mcp_repository_status', 'mcp_platform_health', 'mcp_stack_manifest', 'mcp_database_health',
]);

const SENSITIVE_TARGET = /(secret|credential|token|private.?key|password|\.env|vault)/i;
const COMMAND_CONTROL = /[;&|<>\x60\n\r]|\$\(|\$\{|\\\\|(^|\s)(sudo|su|chmod|chown|curl|wget|nc|ncat|netcat|ssh|scp|sftp|powershell|pwsh|cmd\.exe|bash|sh|python|node|perl|ruby|php|ftp|telnet|iptables|ufw|netsh|reg)(\s|$)/i;

export function evaluateGenXSecurityEvent(event: GenXSecurityEvent): GenXPolicyResult {
  const tool = event.toolName.trim().toLowerCase();
  if (!event.agentId.trim() || !event.principal.trim() || !tool) {
    return { decision: 'DENY', ruleId: 'GX-IDENTITY-001', reason: 'Agent and principal identity are mandatory.', severity: 'HIGH' };
  }
  // A human may propose the dedicated isolated test runner, but execution is
  // never auto-authorized here. REQUIRE_APPROVAL keeps the request behind the
  // existing owner approval endpoint; production and arbitrary commands remain denied.
  if (event.command === undefined && event.action === 'EXECUTE' &&
      tool === 'test_runner' && event.target === 'pa:isolated-test-suite' &&
      event.actorType === 'human' &&
      (event.environment === 'development' || event.environment === 'staging')) {
    return { decision: 'REQUIRE_APPROVAL', ruleId: 'GX-ISOLATED-TEST-APPROVAL-001', reason: 'The isolated test runner may be proposed in development or staging, but requires explicit human approval before execution.', severity: 'HIGH' };
  }
  if (event.command !== undefined || event.action === 'EXECUTE' || BLOCKED_TOOL_NAMES.has(tool)) {
    return { decision: 'DENY', ruleId: 'GX-EXEC-001', reason: 'Arbitrary command execution and offensive security tooling are disabled by Gen-X policy.', severity: 'CRITICAL' };
  }
  if (event.action === 'CREDENTIAL_ACCESS' || SENSITIVE_TARGET.test(event.target ?? '')) {
    return { decision: 'DENY', ruleId: 'GX-SECRETS-001', reason: 'Agents cannot read or export credentials, secrets, private keys, or environment files.', severity: 'CRITICAL' };
  }
  // Validate untrusted target strings before granting any read-only tool exception.
  // Otherwise a nominally safe reader could receive shell-control or injection payloads.
  if (event.target !== undefined && COMMAND_CONTROL.test(event.target)) {
    return { decision: 'DENY', ruleId: 'GX-INJECTION-001', reason: 'Target contains shell-control or command-injection syntax.', severity: 'HIGH' };
  }
  // Owner-confirmed lifecycle request records are allowed only through the
  // owner-guarded API route. This authorizes appending request/audit events;
  // it does not authorize a Supabase Auth mutation or agent execution.
  if (event.toolName === 'ryanai_account_lifecycle' && event.actorType === 'human' &&
      event.ownerAuthorized === true && event.action === 'CREATE' &&
      /^auth\.users\/[0-9a-f-]{36}$/i.test(event.target ?? '')) {
    return { decision: 'ALLOW', ruleId: 'GX-OWNER-LIFECYCLE-REQUEST-001', reason: 'Verified owner may create a pending account-lifecycle request record; no account mutation is authorized by this rule.', severity: 'HIGH' };
  }
  if (event.toolName === 'ryanai_account_lifecycle' && event.actorType === 'human' &&
      event.ownerAuthorized === true && event.ownerConfirmed === true && event.action === 'UPDATE' &&
      /^auth\.users\/[0-9a-f-]{36}$/i.test(event.target ?? '')) {
    return { decision: 'ALLOW', ruleId: 'GX-OWNER-LIFECYCLE-CONFIRM-001', reason: 'Verified owner explicitly confirmed the lifecycle request record; no account mutation is authorized by this rule.', severity: 'HIGH' };
  }
  // Agent memory writes require both a live approved AgentRun and a separate
  // request-specific owner confirmation. A normal approved run alone is not
  // consent to make durable memory changes. Agent deletion is never allowed here.
  if (event.actorType === 'agent' && event.toolName === 'ryanai_agent_memory' &&
      event.target === 'self' && event.approvedAgentRun === true &&
      event.ownerConfirmed === true && (event.action === 'CREATE' || event.action === 'UPDATE')) {
    return { decision: 'ALLOW', ruleId: 'GX-AGENT-MEMORY-WRITE-001', reason: 'A live approved AgentRun with request-specific owner confirmation may create or update only its owner-scoped memory; provenance remains separately recorded.', severity: 'HIGH' };
  }
  // Authenticated human requests may manage only their own Memory Vault records.
  // Agent/service callers do not inherit this exception; their mutations still require approval.
  if (event.actorType === 'human' && event.toolName === 'api_user_memory' && event.target === 'self' &&
      ['READ', 'CREATE', 'UPDATE', 'DELETE'].includes(event.action)) {
    return { decision: 'ALLOW', ruleId: 'GX-HUMAN-MEMORY-001', reason: "Verified user action is limited to that user's own memory records.", severity: 'LOW' };
  }
  if (event.action === 'DELETE' && event.environment === 'production') {
    return { decision: 'DENY', ruleId: 'GX-PROD-DELETE-001', reason: 'Production deletion is prohibited for autonomous agents.', severity: 'CRITICAL' };
  }
  // A direct, authenticated API reasoning request is explicit user consent to use
  // the configured reasoning providers. It does not authorize arbitrary network access.
  if (event.actorType === 'human' && event.toolName === 'api_reasoning_request' &&
      event.action === 'NETWORK' && event.target === 'configured-approved-provider') {
    return { decision: 'ALLOW', ruleId: 'GX-HUMAN-REASONING-001', reason: 'Verified user requested reasoning through the configured provider policy.', severity: 'LOW' };
  }
  // Hosted web search is a separate external-network capability. Only an
  // authenticated human request for the fixed Astra web_search tool is allowed;
  // ordinary reasoning permission and agent/service identity never imply consent.
  if (event.actorType === 'human' && event.toolName === 'api_openai_hosted_web_search' &&
      event.action === 'NETWORK' && event.target === 'openai-hosted:web_search:gpt-6.3-astra') {
    return { decision: 'ALLOW', ruleId: 'GX-HUMAN-OPENAI-WEB-SEARCH-001', reason: 'Verified human explicitly requested the fixed OpenAI Astra hosted web-search capability.', severity: 'MEDIUM' };
  }
  // An approved, owner-bound AgentRun may invoke only the configured reasoning
  // provider through the API-owned gateway. The worker sets approvedAgentRun only
  // after loading the approved run and validating its live lease.
  if (event.actorType === 'agent' && event.approvedAgentRun === true &&
      event.toolName === 'api_agent_reasoning_request' && event.action === 'NETWORK' &&
      event.target === 'configured-approved-provider') {
    return { decision: 'ALLOW', ruleId: 'GX-APPROVED-AGENT-REASONING-001', reason: 'A live, owner-bound, approved AgentRun may use the configured reasoning provider through the API-owned gateway; this does not authorize arbitrary network access.', severity: 'HIGH' };
  }
  // Aerial development inference is an explicit authenticated-human request against
  // the configured development runtime. Staging/production remains approval-gated.
  if (event.actorType === 'human' && event.toolName === 'aerial_ai_ran_inference' &&
      event.action === 'NETWORK' && event.target === 'configured-aerial-runtime' &&
      event.environment === 'development') {
    return { decision: 'ALLOW', ruleId: 'GX-HUMAN-AERIAL-DEV-001', reason: 'Verified user requested inference through the configured development Aerial runtime.', severity: 'LOW' };
  }
  // Calendar event writes are allowed to reach the plugin executor only after
  // owner-bound connection lookup. The executor still requires and consumes a
  // payload-bound HumanGate approval before the adapter can perform the write.
  if (event.actorType === 'human' && event.ownerAuthorized === true &&
      event.toolName === 'plugin_provider_write' &&
      (event.action === 'CREATE' || event.action === 'UPDATE') &&
      (/^plugin-provider:(google-calendar|microsoft-365-calendar):events\.write$/.test(event.target ?? '') ||
       /^plugin-provider:gmail:(messages\.draft|messages\.send)$/.test(event.target ?? '') ||
       /^plugin-provider:github:pull_requests\.write$/.test(event.target ?? '') ||
       /^plugin-provider:slack:messages\.post$/.test(event.target ?? '') ||
       /^plugin-provider:asana:tasks\.write$/.test(event.target ?? '') ||
       /^plugin-provider:linear:issues\.write$/.test(event.target ?? '') ||
       /^plugin-provider:notion:pages\.write$/.test(event.target ?? ''))) {
    return { decision: 'ALLOW', ruleId: 'GX-OWNER-PLUGIN-WRITE-001', reason: 'Verified owner may submit an allowlisted provider mutation to the plugin executor; a separate exact-payload HumanGate approval is mandatory before provider dispatch.', severity: 'HIGH' };
  }
  // Provider reads are allowed only for a verified human acting on their own
  // owner-bound connection, and only for the explicitly enumerated read-only
  // capabilities. This does not authorize agent/service network calls or writes.
  if (event.actorType === 'human' && event.ownerAuthorized === true &&
      event.toolName === 'plugin_provider_read' && event.action === 'NETWORK' &&
      (/^plugin-provider:(google-calendar|microsoft-365-calendar):(events\.read|calendar\.events\.read)$/.test(event.target ?? '') ||
       /^plugin-provider:gmail:(messages\.read|gmail\.messages\.read)$/.test(event.target ?? '') ||
        /^plugin-provider:(google-calendar|microsoft-365-calendar|gmail|github|slack|notion|asana|linear):provider\.health$/.test(event.target ?? '') ||
        /^plugin-provider:notion:pages\.read$/.test(event.target ?? ''))) {
    return { decision: 'ALLOW', ruleId: 'GX-OWNER-PLUGIN-READ-001', reason: 'Verified owner may read data through an explicitly approved, owner-bound, read-only provider connection.', severity: 'LOW' };
  }
  // PA may create an internal Comms task only after the authenticated owner
  // submits the task; this does not grant provider dispatch or message delivery.
  if (tool === 'comms_internal_task_create' && event.action === 'CREATE' &&
      event.target === 'pa:internal-comms-task' &&
      ((event.actorType === 'human' && event.ownerAuthorized === true) ||
       (event.actorType === 'agent' && event.approvedAgentRun === true))) {
    return { decision: 'ALLOW', ruleId: 'GX-PA-INTERNAL-COMMS-001', reason: 'A verified owner route or a live approved owner-bound AgentRun may queue internal Comms work; outbound provider dispatch remains separately gated.', severity: 'HIGH' };
  }
  // A deployment dispatch is allowed only for the fixed Push Deploy workflow
  // after the authenticated owner explicitly supplied the exact release phrase.
  if (tool === 'github_workflow_dispatch' && event.action === 'CREATE' &&
      event.target === 'pa:push-deploy:main' && event.actorType === 'human' &&
      event.ownerAuthorized === true && event.ownerConfirmed === true) {
    return { decision: 'ALLOW', ruleId: 'GX-PA-PUSH-DEPLOY-001', reason: 'The owner explicitly requested Push Deploy for the fixed main-branch release workflow; its exact-SHA CI/security gate still decides whether provider jobs may start.', severity: 'CRITICAL' };
  }
  // An authenticated owner may create a pending review-request record for a canonical main PR.
  // This only opens a 15-minute consent request; it cannot submit a GitHub review or promote code.
  if (tool === 'github_self_patch_approval_request' && event.action === 'CREATE' &&
      event.actorType === 'human' && event.ownerAuthorized === true &&
      /^github-pr-review-request:[1-9]\d*$/.test(event.target ?? '')) {
    return { decision: 'ALLOW', ruleId: 'GX-SELF-PATCH-REQUEST-001', reason: 'Verified owner may create an expiring review request; GitHub review submission and Self-Patch promotion remain separately gated.', severity: 'HIGH' };
  }
  // Release approval request/decision records are owner-only, human-only and audited.
  // These rules authorize recording the decision, never workflow dispatch or deployment.
  if (tool === 'ryanai_provider_release_approval' && event.action === 'CREATE' &&
      event.actorType === 'human' && event.ownerAuthorized === true &&
      /^release-approval-request:[0-9a-f-]{36}$/i.test(event.target ?? '') &&
      (event.environment === 'staging' || event.environment === 'production')) {
    return { decision: 'ALLOW', ruleId: 'GX-RELEASE-APPROVAL-REQUEST-001', reason: 'Verified owner may create a pending exact-candidate release approval request; no provider workflow or deployment is authorized.', severity: 'CRITICAL' };
  }
  if (tool === 'ryanai_provider_release_approval' && event.action === 'UPDATE' &&
      event.actorType === 'human' && event.ownerAuthorized === true && event.ownerConfirmed === true &&
      /^release-approval-decision:[0-9a-f-]{36}$/i.test(event.target ?? '') &&
      (event.environment === 'staging' || event.environment === 'production')) {
    return { decision: 'ALLOW', ruleId: 'GX-RELEASE-APPROVAL-DECISION-001', reason: 'A distinct verified owner explicitly confirmed a request-specific release decision; manifest verification and provider gates remain mandatory.', severity: 'CRITICAL' };
  }
  // Self-Patch promotion is a distinct critical operation. Owner confirmation alone
  // is not Gen-X authorization; keep it approval-gated until a dedicated adapter
  // supplies independently verified, exact-PR/SHA/diff authorization evidence.
  if (tool === 'github_self_patch_promotion' && event.action === 'UPDATE') {
    return { decision: 'REQUIRE_APPROVAL', ruleId: 'GX-SELF-PATCH-PROMOTION-001', reason: 'Self-Patch promotion requires independent Gen-X authorization bound to the canonical PR, exact head SHA and proposed diff; owner confirmation alone is insufficient.', severity: 'CRITICAL' };
  }
  if (event.action === 'CREATE' || event.action === 'UPDATE' || event.action === 'DELETE' || event.action === 'NETWORK') {
    return { decision: 'REQUIRE_APPROVAL', ruleId: 'GX-HIL-001', reason: 'Mutating or network actions require an authenticated human approval and scoped credentials.', severity: 'HIGH' };
  }
  if (event.actorType === 'agent' && event.action === 'READ' &&
      ['pa:runtime-diagnostics', 'pa:repository-status', 'pa:ai-inspector-audit-report'].includes(event.target ?? '') &&
      event.approvedAgentRun !== true) {
    return { decision: 'DENY', ruleId: 'GX-APPROVED-PA-READ-001', reason: 'PA worker reads require a revalidated approved AgentRun and live execution lease.', severity: 'HIGH' };
  }
  if (tool === 'system_diagnostics' && event.target === 'pa:runtime-diagnostics' && event.actorType === 'agent' && event.approvedAgentRun !== true) {
    return { decision: 'DENY', ruleId: 'GX-APPROVED-DIAGNOSTICS-001', reason: 'Agent diagnostics require a revalidated approved AgentRun and live execution lease.', severity: 'HIGH' };
  }
  if (event.action === 'READ' && SAFE_READ_ONLY_TOOLS.has(tool)) {
    return { decision: 'ALLOW', ruleId: 'GX-READ-001', reason: 'Known read-only tool is allowed within its own access controls.', severity: 'LOW' };
  }
  return { decision: 'REQUIRE_APPROVAL', ruleId: 'GX-DEFAULT-DENY-001', reason: 'Unknown tools and actions are not trusted by default.', severity: 'MEDIUM' };
}

export type GenXHumanGatePhase = 'assign_reviewer' | 'review' | 'approval';

export interface GenXHumanGateDecisionContext {
  phase: GenXHumanGatePhase;
  actorType: 'human' | 'agent' | 'service';
  actorUserId: string;
  ownerUserId: string;
  reviewerUserId: string;
}

/**
 * Deterministic HumanGate authorization adapter. Identity and participant IDs
 * must come from the authenticated session and persisted gate row, never from
 * request-body claims. Database triggers independently enforce the same split.
 */
export function evaluateGenXHumanGateDecision(
  context: GenXHumanGateDecisionContext,
): GenXPolicyResult {
  const { phase, actorType, actorUserId, ownerUserId, reviewerUserId } = context;
  if (actorType !== 'human' || !actorUserId.trim() || !ownerUserId.trim() ||
      !reviewerUserId.trim() || reviewerUserId === ownerUserId) {
    return {
      decision: 'DENY',
      ruleId: 'GX-HUMAN-GATE-INDEPENDENCE-001',
      reason: 'HumanGate requires verified human identities and a reviewer distinct from the request owner.',
      severity: 'CRITICAL',
    };
  }
  if (phase === 'assign_reviewer' && actorUserId === ownerUserId) {
    return {
      decision: 'ALLOW',
      ruleId: 'GX-HUMAN-GATE-ASSIGN-001',
      reason: 'The authenticated request owner may assign a different human reviewer before review begins.',
      severity: 'HIGH',
    };
  }
  if (phase === 'review' && actorUserId === reviewerUserId) {
    return {
      decision: 'ALLOW',
      ruleId: 'GX-HUMAN-GATE-REVIEW-001',
      reason: 'Only the assigned independent human reviewer may submit the review decision.',
      severity: 'HIGH',
    };
  }
  if (phase === 'approval' && actorUserId === ownerUserId && actorUserId !== reviewerUserId) {
    return {
      decision: 'ALLOW',
      ruleId: 'GX-HUMAN-GATE-APPROVAL-001',
      reason: 'The request owner may make the separate approval decision after the assigned reviewer accepts.',
      severity: 'CRITICAL',
    };
  }
  return {
    decision: 'DENY',
    ruleId: 'GX-HUMAN-GATE-INDEPENDENCE-001',
    reason: 'The authenticated human is not authorized for this HumanGate phase.',
    severity: 'CRITICAL',
  };
}

export function isGenXOffensiveTool(toolName: string): boolean {
  return BLOCKED_TOOL_NAMES.has(toolName.trim().toLowerCase());
}
