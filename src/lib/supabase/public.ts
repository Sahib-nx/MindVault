import "server-only";

import { createClient } from "@supabase/supabase-js";

import { getSupabasePublicConfig } from "@/lib/supabase/config";

/**
 * Stateless public Supabase client for anonymous read-only RPCs.
 *
 * It uses only the public URL and publishable key, never reads browser session
 * state or the service-role secret, and cannot act as a signed-in user. Public
 * share pages use this client so they can never fall back to private data.
 */
export function createPublicSupabaseClient() {
  const { url, publishableKey } = getSupabasePublicConfig();
  return createClient(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
