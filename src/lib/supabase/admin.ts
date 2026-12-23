import "server-only";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";

import { createIsolatedAdminClient } from "@/lib/supabase/admin-client";
import { getSupabaseAdminConfig } from "@/lib/supabase/config";

/**
 * Administrative Supabase client (secret key, bypasses RLS).
 *
 * Used only by the narrow server-side credential vault
 * (`src/lib/ai/credential-service.ts`) and the narrow embedding job client
 * (`src/lib/embeddings/embedding-job-client.ts`), because
 * `user_ai_credentials`, `resource_embeddings` and `embedding_jobs` have no
 * anon or authenticated access. Every credential query is filtered by a user
 * id verified from `supabase.auth.getClaims()`; embedding worker RPCs only
 * claim/complete/fail durable jobs whose user id is stored in Postgres.
 * Ordinary settings, search and library operations keep using the
 * user-scoped server client so RLS applies.
 *
 * Isolation rules:
 * - Never import this file in a Client Component (`server-only` enforces it).
 * - Uses SUPABASE_SECRET_KEY only; never the user's access token or cookies.
 * - No session persistence, no automatic token refresh, no URL session
 *   detection, and no inherited Authorization headers.
 * - Never use it as a shortcut around authorization checks.
 * - Never return its results or errors directly to a user.
 */
export function createAdminClient() {
  const { url, secretKey } = getSupabaseAdminConfig();

  return createIsolatedAdminClient({ url, secretKey }, (adminUrl, adminKey, options) =>
    createSupabaseClient(adminUrl, adminKey, options),
  );
}
