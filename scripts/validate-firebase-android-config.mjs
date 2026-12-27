#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_PROJECT_ID = 'ryanai-5f5fc';
const EXPECTED_PROJECT_NUMBER = '840424993373';
const EXPECTED_ANDROID_PACKAGE = 'co.ryanganyane.ryanai';

export function decodeFirebaseAndroidConfigBase64(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Firebase base64 configuration is empty.');
  }
  let compact = value.trim();
  compact = compact.replace(/^["']|["']$/g, '');
  compact = compact.replace(/^data:application\/json;base64,/i, '');
  compact = compact.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!compact || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 === 1) {
    throw new Error('Firebase value is neither JSON nor valid base64/base64url. Store the complete google-services.json or its base64 encoding.');
  }
  compact = compact.replace(/=+$/, '');
  compact += '='.repeat((4 - (compact.length % 4)) % 4);
  const decoded = Buffer.from(compact, 'base64').toString('utf8');
  if (!decoded.trim().startsWith('{')) {
    throw new Error('Decoded Firebase value is not a JSON object. Store the complete google-services.json, not a Firebase API key or project ID.');
  }
  return decoded;
}

function parseJsonConfig(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Firebase configuration is empty.');
  }
  try {
    return JSON.parse(value.replace(/^\uFEFF/, '').trim());
  } catch {
    throw new Error('Firebase configuration is not valid JSON.');
  }
}

function validateParsedConfig(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Firebase configuration must be a JSON object.');
  }
  const clients = Array.isArray(parsed.client) ? parsed.client : [];
  const matchingClient = clients.find((client) =>
    client?.client_info?.android_client_info?.package_name === EXPECTED_ANDROID_PACKAGE
  );
  if (!matchingClient) {
    throw new Error('Firebase config does not contain Android package ' + EXPECTED_ANDROID_PACKAGE + '.');
  }
  if (parsed.project_info?.project_id !== EXPECTED_PROJECT_ID) {
    throw new Error('Firebase config project_id must be ' + EXPECTED_PROJECT_ID + '.');
  }
  if (String(parsed.project_info?.project_number ?? '') !== EXPECTED_PROJECT_NUMBER) {
    throw new Error('Firebase config project_number must match RyanAI project ' + EXPECTED_PROJECT_NUMBER + '.');
  }
  if (typeof matchingClient.client_info?.mobilesdk_app_id !== 'string' || !matchingClient.client_info.mobilesdk_app_id.trim()) {
    throw new Error('Firebase config is missing the matching Android mobilesdk_app_id.');
  }
  return parsed;
}

export function validateFirebaseAndroidConfig({ raw = '', encoded = '' } = {}) {
  let parsed;
  let rawError;

  // Prefer the raw JSON secret. If it is malformed, try the dedicated
  // base64 secret before failing; this supports deployments that retain an
  // obsolete raw secret while migrating to the base64 secret.
  if (typeof raw === 'string' && raw.trim()) {
    try {
      parsed = parseJsonConfig(raw);
    } catch {
      try {
        parsed = parseJsonConfig(decodeFirebaseAndroidConfigBase64(raw));
      } catch (error) {
        rawError = error instanceof Error ? error.message : 'invalid configuration.';
      }
    }
    if (parsed) return validateParsedConfig(parsed);
  }

  if (typeof encoded === 'string' && encoded.trim()) {
    try {
      parsed = parseJsonConfig(decodeFirebaseAndroidConfigBase64(encoded));
    } catch (error) {
      throw new Error('FIREBASE_ANDROID_GOOGLE_SERVICES_JSON_BASE64 is invalid: ' + (error instanceof Error ? error.message : 'invalid configuration.'));
    }
    return validateParsedConfig(parsed);
  }

  if (rawError) {
    throw new Error('FIREBASE_ANDROID_GOOGLE_SERVICES_JSON is invalid: ' + rawError);
  }
  throw new Error('No Firebase Android app configuration was supplied. Register Android package ' + EXPECTED_ANDROID_PACKAGE + ' in Firebase project ' + EXPECTED_PROJECT_ID + ' and supply its generated google-services.json.');
}

export function writeFirebaseAndroidConfig({ env = process.env, outputPath = 'google-services.json' } = {}) {
  const config = validateFirebaseAndroidConfig({
    raw: env.FIREBASE_ANDROID_GOOGLE_SERVICES_JSON || '',
    encoded: env.FIREBASE_ANDROID_GOOGLE_SERVICES_JSON_BASE64 || '',
  });
  writeFileSync(outputPath, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  return config;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    writeFirebaseAndroidConfig();
    process.stdout.write('Firebase Android client metadata validated for ' + EXPECTED_ANDROID_PACKAGE + '.\n');
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : 'Firebase Android config validation failed.') + '\n');
    process.exitCode = 1;
  }
}
