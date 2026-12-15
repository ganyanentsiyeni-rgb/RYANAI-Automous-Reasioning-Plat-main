// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  OAUTH_CALLBACK_ERROR_KEY,
  clearOAuthCallbackError,
  peekOAuthCallbackError,
  readOAuthCallbackError,
  storeOAuthCallbackError,
} from './oauthCallbackError';

describe('readOAuthCallbackError', () => {
  it('returns the provider description from a PKCE query-string error', () => {
    expect(
      readOAuthCallbackError({
        search: '?error=server_error&error_description=Unable+to+exchange+external+code',
        hash: '',
      }),
    ).toBe('Unable to exchange external code');
  });

  it('reads an error carried in the URL fragment', () => {
    expect(
      readOAuthCallbackError({ search: '', hash: '#error=access_denied&error_description=User%20denied%20access' }),
    ).toBe('User denied access');
  });

  it('ignores hash-router paths, which are navigation rather than OAuth fragments', () => {
    expect(readOAuthCallbackError({ search: '', hash: '#/signin' })).toBeNull();
  });

  it('does not treat a successful PKCE return as an error', () => {
    expect(readOAuthCallbackError({ search: '?code=abc123', hash: '' })).toBeNull();
  });

  it('never surfaces access tokens from a success fragment', () => {
    expect(
      readOAuthCallbackError({ search: '', hash: '#access_token=SECRET_TOKEN&token_type=bearer' }),
    ).toBeNull();
  });

  it('truncates very long provider messages', () => {
    const message = readOAuthCallbackError({ search: `?error=x&error_description=${'a'.repeat(400)}`, hash: '' });
    expect(message).toHaveLength(301);
    expect(message?.endsWith('…')).toBe(true);
  });
});

describe('stored OAuth callback error', () => {
  beforeEach(() => {
    sessionStorage.removeItem(OAUTH_CALLBACK_ERROR_KEY);
  });

  it('keeps the message until it is explicitly cleared', () => {
    storeOAuthCallbackError('Provider is not enabled');
    expect(peekOAuthCallbackError()).toBe('Provider is not enabled');
    expect(peekOAuthCallbackError()).toBe('Provider is not enabled');
    clearOAuthCallbackError();
    expect(peekOAuthCallbackError()).toBeNull();
  });
});
