#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const config = JSON.parse(fs.readFileSync(path.join(root, 'scripts/ci/production-environment-parity.json'), 'utf8'));
const [secretsPath, variablesPath] = process.argv.slice(2);
if (!secretsPath || !variablesPath) {
  console.error('Usage: node scripts/audit-production-environment-parity.mjs <environment-secrets.json> <environment-variables.json>');
  process.exit(2);
}
const secretsPayload = JSON.parse(fs.readFileSync(secretsPath, 'utf8'));
const variablesPayload = JSON.parse(fs.readFileSync(variablesPath, 'utf8'));
const names = (payload, key) => new Set((Array.isArray(payload) ? payload : [payload]).flatMap((page) => page[key] ?? []).map((item) => item.name).filter((name) => typeof name === 'string'));
const secrets = names(secretsPayload, 'secrets');
const variables = names(variablesPayload, 'variables');
const missingSecrets = config.required_secrets.filter((name) => !secrets.has(name));
const missingVariables = config.required_variables.filter((name) => !variables.has(name));
const productionTemplate = fs.readFileSync(path.join(root, '.env.production.example'), 'utf8');
const productionTemplateNames = new Set(productionTemplate.split(/\r?\n/).map((line) => line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=/)?.[1]).filter(Boolean));
const missingDockerRuntimeTemplateNames = config.docker_runtime_required_secrets.filter((name) => !productionTemplateNames.has(name));
const optionalMissing = config.optional_provider_secrets.filter((name) => !secrets.has(name));
const optionalRuntimeMissing = (config.optional_runtime_secrets ?? []).filter((name) => !secrets.has(name));
const optionalVariablesMissing = (config.optional_variables ?? []).filter((name) => !variables.has(name));
const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile.Environment_secrets'), 'utf8');
const dockerSecretNames = new Set([...dockerfile.matchAll(/\b([A-Z][A-Z0-9_]*(?:API_KEY|AUTH_KEY|AUTH_TOKEN))=""/g)].map((match) => match[1]));
const undeclaredDockerSecrets = config.optional_provider_secrets.filter((name) => !dockerSecretNames.has(name));
if (undeclaredDockerSecrets.length) {
  console.error('Parity contract error: optional provider secrets are not declared as empty runtime placeholders in Dockerfile.Environment_secrets: ' + undeclaredDockerSecrets.join(', '));
  process.exit(1);
}
const report = {
  environment: config.environment,
  required_secret_names: config.required_secrets.length,
  required_variable_names: config.required_variables.length,
  missing_required_secrets: missingSecrets,
  missing_required_variables: missingVariables,
  missing_docker_runtime_template_names: missingDockerRuntimeTemplateNames,
  optional_provider_secrets_absent: optionalMissing,
  optional_runtime_secrets_absent: optionalRuntimeMissing,
  optional_variables_absent: optionalVariablesMissing,
  values_read_or_printed: false
};
console.log(JSON.stringify(report, null, 2));
if (missingSecrets.length || missingVariables.length || missingDockerRuntimeTemplateNames.length) process.exit(1);
