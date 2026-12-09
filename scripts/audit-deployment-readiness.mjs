#!/usr/bin/env node
import process from 'node:process';

const targets = [{
  name: 'Netlify',
  role: 'sole-application-hosting-target',
  default: true,
  gate: 'NETLIFY_DEPLOY_ENABLED',
  required: ['NETLIFY_AUTH_TOKEN','NETLIFY_SITE_ID','NETLIFY_HEALTH_URL','NETLIFY_CLI_VERSION'],
}];

function isConfigured(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return normalized !== '' && normalized !== 'false' && normalized !== '0';
}

export function auditDeploymentTargets(env = process.env) {
  return targets.map(({ name, role, default: isDefault, gate, required }) => {
    const enabled = env[gate] === 'true';
    const missing = enabled ? required.filter((key) => !isConfigured(env[key])) : [];
    return {
      name, role, default: isDefault, gate,
      status: !enabled ? 'DISABLED' : missing.length ? 'BLOCKED' : 'READY',
      missing, deploymentAttempted: false,
    };
  });
}

const results = auditDeploymentTargets();
for (const item of results) {
  const suffix = item.status === 'BLOCKED' ? ` | missing: ${item.missing.join(', ')}` : '';
  const primary = item.default ? ' | DEFAULT' : '';
  console.log(`${item.status}${primary} | ${item.name} | role: ${item.role} | gate: ${item.gate}${suffix}`);
}
console.log(`\\nDeployment readiness: ${results.filter((item) => item.status === 'READY').length} ready, ${results.filter((item) => item.status === 'BLOCKED').length} blocked, ${results.filter((item) => item.status === 'DISABLED').length} disabled. No deployments were triggered.`);
if (process.argv.includes('--strict') && results.some((item) => item.status === 'BLOCKED')) process.exitCode = 1;
