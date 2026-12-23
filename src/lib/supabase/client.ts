import "client-only";

import { createBrowserClient } from "@supabase/ssr";

import { getSupabasePublicConfig } from "@/lib/supabase/config";

/**
 * Browser Supabase client.
 *
 * Uses the publishable key and the signed-in user's session. All access is
 * limited by Row Level Security. Never import the admin client here.
 */
export function createClient() {
  const { url, publishableKey } = getSupabasePublicConfig();
  return createBrowserClient(url, publishableKey);
}
