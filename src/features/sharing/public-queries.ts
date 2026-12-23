import "server-only";

import { createPublicSupabaseClient } from "@/lib/supabase/public";
import { hashShareToken } from "@/features/sharing/token";
import { isValidShareToken, parsePublicSharedResourceRow } from "@/features/sharing/share-core";
import type { PublicSharedResource } from "@/features/sharing/types";

/**
 * Looks up one active, non-expired shared resource through the anonymous
 * security-definer RPC. The raw token is hashed before the call, and the RPC
 * returns only whitelisted public fields. Invalid format returns null without
 * touching the database. Errors are thrown without including the token.
 */
export async function getPublicSharedResource(
  rawToken: string,
): Promise<PublicSharedResource | null> {
  if (!isValidShareToken(rawToken)) return null;

  const supabase = createPublicSupabaseClient();
  const tokenHash = hashShareToken(rawToken);
  const { data, error } = await supabase.rpc("get_shared_resource", {
    p_token_hash: tokenHash,
  });

  if (error) {
    throw new Error("Public share lookup failed.");
  }

  const rows = Array.isArray(data) ? data : data ? [data] : [];
  return parsePublicSharedResourceRow(rows[0] ?? null);
}
