import "server-only";

import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";

import { getSupabasePublicConfig } from "@/lib/supabase/config";

/**
 * Server Supabase client for Server Components, Server Actions and Route
 * Handlers. It forwards the signed-in user's session from cookies, so every
 * query runs as that user and respects Row Level Security.
 *
 * Create a new client for each request. Never cache it in a module variable.
 */
export async function createClient() {
  const { url, publishableKey } = getSupabasePublicConfig();
  const cookieStore = await cookies();

  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Server Components cannot write cookies. This is safe to ignore
          // because the proxy refreshes the session on every request.
        }
      },
    },
  });
}
