#!/usr/bin/env node
import process from 'node:process';

const targets = [
  {
    name: 'Render',
    role: 'priority-1-production-deployment',
    default: true,
    gate: 'RENDER_STAGING_DEPLOY_ENABLED',
    required: ['RENDER_API_KEY','RENDER_STAGING_SERVICE_ID','RENDER_STAGING_API_URL','RENDER_STAGING_ISOLATION_CONFIRMED'],
  },
  {
    name: 'Railway',
    role: 'priority-2-production-deployment',
    default: true,
    gate: 'RAILWAY_STAGING_DEPLOY_ENABLED',
    required: ['RAILWAY_STAGING_TOKEN','RAILWAY_STAGING_PROJECT_ID','RAILWAY_STAGING_SERVICE_ID','RAILWAY_STAGING_ENVIRONMENT_ID','RAILWAY_STAGING_ISOLATION_CONFIRMED'],
  },
  {
    name: 'Netlify',
    role: 'priority-3-production-deployment',
    default: true,
    gate: 'NETLIFY_DEPLOY_ENABLED',
    required: ['NETLIFY_AUTH_TOKEN','NETLIFY_SITE_ID','NETLIFY_HEALTH_URL','NETLIFY_CLI_VERSION'],
  },
];

const targetNames = targets.map(({ name }) => name);
if (new Set(targetNames).size !== targetNames.length) {
  throw new Error('Deployment readiness target names must be unique.');
}
if (targets.length !== 3 || targetNames.join(',') !== 'Render,Railway,Netlify') {
  throw new Error('RyanAI deployment readiness must contain exactly Render, Railway, and Netlify.');
}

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
      name,
      role,
      default: isDefault,
      gate,
      status: !enabled ? 'DISABLED' : missing.length ? 'BLOCKED' : 'READY',
      missing,
      deploymentAttempted: false,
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
