/**
 * Pure factory/options helper for the server-only administrative Supabase
 * client. It never reads environment variables, cookies or user sessions.
 *
 * Production code must call `createAdminClient()` from the server-only
 * `src/lib/supabase/admin.ts` module. This helper is separate only so unit
 * tests can verify the admin client's isolation options.
 */

export const ADMIN_CLIENT_AUTH_OPTIONS = {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
} as const;

export const ADMIN_CLIENT_GLOBAL_OPTIONS = {
  // Deliberately empty: no inherited user Authorization or cookie headers.
  headers: {},
} as const;

export const ADMIN_CLIENT_OPTIONS = {
  auth: ADMIN_CLIENT_AUTH_OPTIONS,
  global: ADMIN_CLIENT_GLOBAL_OPTIONS,
} as const;

export interface AdminClientConfig {
  url: string;
  secretKey: string;
}

export function createIsolatedAdminClient<T>(
  config: AdminClientConfig,
  factory: (url: string, key: string, options: typeof ADMIN_CLIENT_OPTIONS) => T,
): T {
  return factory(config.url, config.secretKey, ADMIN_CLIENT_OPTIONS);
}
