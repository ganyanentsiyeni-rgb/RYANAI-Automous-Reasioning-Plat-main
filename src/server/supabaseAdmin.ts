/** Resolve the privileged Supabase API key for server-only components.
 * Prefer the current secret-key format; retain the legacy service-role key during migration.
 * Never use this helper in browser or mobile code.
 */
export function getSupabaseAdminKey(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim() || null;
}

export function requireSupabaseAdminKey(env: NodeJS.ProcessEnv = process.env): string {
  const key = getSupabaseAdminKey(env);
  if (!key) throw new Error('SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY is required for server-side Supabase access.');
  return key;
}
