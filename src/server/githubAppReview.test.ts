import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createGitHubAppJwt,
  readGitHubReviewAppConfig,
  type GitHubReviewAppConfig,
} from './githubAppReview.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const config: GitHubReviewAppConfig = {
  appId: '5864885',
  installationId: '12345678',
  privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
};

describe('GitHub App read-only review-request identity', () => {
  it('requires the expected app ID, installation ID and private key', () => {
    expect(readGitHubReviewAppConfig({
      GITHUB_REVIEW_APP_ID: '5864885',
      GITHUB_REVIEW_INSTALLATION_ID: '12345678',
      GITHUB_REVIEW_APP_PRIVATE_KEY: config.privateKey,
    })).not.toBeNull();
    expect(readGitHubReviewAppConfig({
      GITHUB_REVIEW_APP_ID: 'wrong',
      GITHUB_REVIEW_INSTALLATION_ID: '12345678',
      GITHUB_REVIEW_APP_PRIVATE_KEY: config.privateKey,
    })).toBeNull();
    expect(readGitHubReviewAppConfig({
      GITHUB_REVIEW_APP_ID: '5864885',
      GITHUB_REVIEW_INSTALLATION_ID: 'not-an-installation',
      GITHUB_REVIEW_APP_PRIVATE_KEY: config.privateKey,
    })).toBeNull();
  });

  it('creates a short-lived RS256 App JWT for read-only PR inspection', () => {
    const jwt = createGitHubAppJwt(config, 1_800_000_000);
    expect(jwt.split('.')).toHaveLength(3);
    expect(Buffer.from(jwt.split('.')[1], 'base64url').toString()).toContain('"iss":"5864885"');
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
    expect(payload.exp - payload.iat).toBe(9 * 60);
  });

  it('does not expose a GitHub App review-submission API that could impersonate a human', async () => {
    const module = await import('./githubAppReview.js');
    expect('submitOwnerApprovedGitHubReview' in module).toBe(false);
  });
});
