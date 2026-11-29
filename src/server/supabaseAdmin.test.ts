import { describe, expect, it } from 'vitest';
import { getSupabaseAdminKey, requireSupabaseAdminKey } from './supabaseAdmin.js';

describe('Supabase server key resolution', () => {
  it('prefers the current secret key when both formats are configured', () => {
    expect(getSupabaseAdminKey({ SUPABASE_SECRET_KEY: ' sb_secret_new ', SUPABASE_SERVICE_ROLE_KEY: 'legacy' } as NodeJS.ProcessEnv)).toBe('sb_secret_new');
  });
  it('falls back to the legacy service-role key during migration', () => {
    expect(getSupabaseAdminKey({ SUPABASE_SERVICE_ROLE_KEY: ' legacy ' } as NodeJS.ProcessEnv)).toBe('legacy');
  });
  it('does not treat a publishable key as an admin credential', () => {
    expect(getSupabaseAdminKey({ SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_public' } as NodeJS.ProcessEnv)).toBeNull();
  });
  it('returns null when no server key is configured', () => {
    expect(getSupabaseAdminKey({} as NodeJS.ProcessEnv)).toBeNull();
  });
  it('fails closed when a required server key is missing', () => {
    expect(() => requireSupabaseAdminKey({} as NodeJS.ProcessEnv)).toThrow(/SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY/);
  });
});
