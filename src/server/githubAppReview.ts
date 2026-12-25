import { createSign } from 'node:crypto';

export const GITHUB_REVIEW_REPOSITORY =
  'ganyanentsiyeni-rgb/RYANAI-Automous-Reasioning-Plat-main';
export const GITHUB_REVIEW_APP_ID = '5864885';
const API_VERSION = '2022-11-28';
const REQUEST_TIMEOUT_MS = 10_000;

export interface GitHubReviewAppConfig {
  appId: string;
  installationId: string;
  privateKey: string;
}

type FetchLike = typeof fetch;

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

export function readGitHubReviewAppConfig(
  env: NodeJS.ProcessEnv = process.env,
): GitHubReviewAppConfig | null {
  const appId = env.GITHUB_REVIEW_APP_ID?.trim();
  const installationId = env.GITHUB_REVIEW_INSTALLATION_ID?.trim();
  const privateKey = env.GITHUB_REVIEW_APP_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
  if (appId !== GITHUB_REVIEW_APP_ID || !installationId || !/^\d+$/.test(installationId) ||
      !privateKey?.includes('-----BEGIN') || !privateKey.includes('PRIVATE KEY-----')) return null;
  return { appId, installationId, privateKey };
}

export function createGitHubAppJwt(config: GitHubReviewAppConfig, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ iat: nowSeconds - 60, exp: nowSeconds + 8 * 60, iss: config.appId }));
  const unsigned = header + '.' + payload;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  return unsigned + '.' + signer.sign(config.privateKey).toString('base64url');
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return await response.json().catch(() => ({})) as Record<string, unknown>;
}

export async function getGitHubReviewInstallationToken(
  config: GitHubReviewAppConfig,
  fetcher: FetchLike,
): Promise<string | null> {
  let jwt: string;
  try {
    jwt = createGitHubAppJwt(config);
  } catch {
    return null;
  }
  const response = await fetcher(
    `https://api.github.com/app/installations/${config.installationId}/access_tokens`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + jwt,
        'X-GitHub-Api-Version': API_VERSION,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ repositories: ['RYANAI-Automous-Reasioning-Plat-main'] }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );
  const payload = await json(response);
  return response.ok && typeof payload.token === 'string' ? payload.token : null;
}
