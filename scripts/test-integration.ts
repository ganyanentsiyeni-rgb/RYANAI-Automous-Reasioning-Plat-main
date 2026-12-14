#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import net from 'node:net';
import { checkWebSocket } from './check-websocket.js';
import { redisPing } from './redis-probe.mjs';
import { config } from 'dotenv';

config({ quiet: true });

const execFileAsync = promisify(execFile);
const timeoutMs = Number(
  process.env.INTEGRATION_TIMEOUT_MS || process.env.API_TIMEOUT || 5000,
);
const apiBase = (process.env.API_BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const webBase = (process.env.WEB_URL || process.env.WEB_BASE_URL || 'http://127.0.0.1:9090').replace(/\/+$/, '');
const mcpBase = (process.env.MCP_URL || 'http://127.0.0.1:8765').replace(/\/+$/, '');
const adminToken = process.env.TEST_ADMIN_ACCESS_TOKEN?.trim();
const results = [];

async function check(name, operation) {
  try {
    await operation();
    results.push(true);
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push(false);
    console.error(
      `FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function json(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json().catch(() => null);
}

async function compose(service, args) {
  await execFileAsync(
    process.platform === 'win32' ? 'docker.exe' : 'docker',
    ['compose', 'exec', '-T', service, ...args],
    { timeout: timeoutMs },
  );
}

function tcpProbe(connectionUrl, label) {
  const parsed = new URL(connectionUrl);
  const port = Number(parsed.port || (parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:' ? 5432 : 6379));

  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: parsed.hostname, port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`${label} connection timed out`));
    }, timeoutMs);

    socket.once('connect', () => {
      clearTimeout(timer);
      socket.end();
      resolve();
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.once('close', () => clearTimeout(timer));
  });
}


if (process.env.DATABASE_URL) {
  await check('PostgreSQL connection', () =>
    tcpProbe(process.env.DATABASE_URL, 'PostgreSQL'),
  );
} else {
  await check('PostgreSQL connection', () =>
    compose('postgres', ['pg_isready', '-U', 'ryanai', '-d', 'ryanai_db']),
  );
}

if (process.env.REDIS_URL) {
  await check('Redis connection', () => redisPing(process.env.REDIS_URL, { timeoutMs }));
} else {
  await check('Redis connection', () =>
    compose('redis', ['redis-cli', '--no-auth-warning', 'ping']),
  );
}

await check('API readiness and required dependencies', async () => {
  const configuredReadinessTimeoutMs = Number(
    process.env.API_READINESS_TIMEOUT_MS || 30000,
  );
  const readinessTimeoutMs = Number.isFinite(configuredReadinessTimeoutMs)
    ? Math.max(1000, Math.min(configuredReadinessTimeoutMs, 120000))
    : 30000;
  const readinessIntervalMs = 500;
  const requiredStableSamples = 3;
  const requiredServices = [
    'api',
    'database',
    'runtimeStateStore',
    'agentCheckpointer',
    'agentQueueListener',
  ];
  const deadline = Date.now() + readinessTimeoutMs;
  let consecutiveHealthySamples = 0;
  let lastFailure = 'No readiness response received';

  while (Date.now() < deadline) {
    const remainingMs = deadline - Date.now();
    try {
      const response = await fetch(`${apiBase}/readyz`, {
        signal: AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, remainingMs))),
      });
      const body = await response.json().catch(() => null);
      const services = body?.services ?? {};
      const modeAwareRequiredServices = services.runtimeStateStoreBackend === 'postgres'
        ? requiredServices
        : [...requiredServices, 'redis'];
      const missingServices = modeAwareRequiredServices.filter(
        (service) => services[service] !== true,
      );

      if (
        response.ok
        && body?.status === 'online'
        && missingServices.length === 0
      ) {
        consecutiveHealthySamples += 1;
        if (consecutiveHealthySamples >= requiredStableSamples) return;
        lastFailure = `healthy sample ${consecutiveHealthySamples}/${requiredStableSamples}`;
      } else {
        consecutiveHealthySamples = 0;
        lastFailure = `HTTP ${response.status}; status=${body?.status ?? 'missing'}; unhealthy services=${missingServices.join(', ') || 'readiness status mismatch'}`;
      }
    } catch (error) {
      consecutiveHealthySamples = 0;
      lastFailure = error instanceof Error ? error.message : String(error);
    }

    const sleepMs = Math.min(readinessIntervalMs, Math.max(0, deadline - Date.now()));
    if (sleepMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, sleepMs));
    }
  }

  throw new Error(
    `API did not remain ready for ${requiredStableSamples} consecutive /readyz samples within ${readinessTimeoutMs}ms: ${lastFailure}`,
  );
});

await check('Web document and built assets', async () => {
  const response = await fetch(`${webBase}/`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const html = await response.text();
  const assetPaths = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))(?:\?[^"]*)?"/g)]
    .map((match) => match[1])
    .filter((path) => path.startsWith('/'));
  if (assetPaths.length === 0) throw new Error('No built JavaScript or CSS assets were referenced by the web document');
  for (const assetPath of assetPaths) {
    const asset = await fetch(new URL(assetPath, webBase), { signal: AbortSignal.timeout(timeoutMs) });
    if (!asset.ok) throw new Error(`Built asset ${assetPath} returned HTTP ${asset.status}`);
  }
});

await check('MCP health endpoint', async () => {
  const body = await json(`${mcpBase}/health`);
  if (body?.status !== 'ok') throw new Error('MCP is unhealthy');
});

await check('WebSocket endpoint rejects anonymous upgrades', () =>
  checkWebSocket(apiBase, timeoutMs, { expectedStatus: 401 }),
);

let skipped = 0;
if (adminToken) {
  await check('Authenticated admin WebSocket accepts upgrades', () =>
    checkWebSocket(apiBase, timeoutMs, { token: adminToken }),
  );
} else {
  skipped++;
  console.log(
    'SKIP Authenticated admin WebSocket: set TEST_ADMIN_ACCESS_TOKEN to a Supabase admin access token',
  );
}
const passed = results.filter(Boolean).length;
console.log(`\nIntegration checks: ${passed}/${results.length} passed; ${skipped} skipped`);
if (passed !== results.length) process.exitCode = 1;
