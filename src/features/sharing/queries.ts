import "server-only";

import { createClient } from "@/lib/supabase/server";
import { fallbackTitleFromUrl } from "@/lib/url";
import type { ResourceShareSummary, SharedLinkListItem } from "@/features/sharing/types";
import { isMissingSharingStorageError } from "@/features/sharing/share-errors";

interface ShareRow {
  id: string;
  resource_id: string;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

function mapShareRow(row: ShareRow): ResourceShareSummary {
  return {
    id: row.id,
    resourceId: row.resource_id,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

/**
 * Owner-scoped share links for one resource. Token hashes are never selected.
 * Returns an empty list if the Phase 8 migration has not been applied yet.
 */
export async function getResourceShares(resourceId: string): Promise<ResourceShareSummary[]> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return [];

  const { data, error } = await supabase
    .from("resource_shares")
    .select("id, resource_id, expires_at, revoked_at, created_at")
    .eq("user_id", userId)
    .eq("resource_id", resourceId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    if (isMissingSharingStorageError(error)) return [];
    throw new Error(`getResourceShares failed: ${error.message}`);
  }

  return ((data ?? []) as unknown as ShareRow[]).map(mapShareRow);
}

/**
 * All recent share links owned by the signed-in user, with resource titles.
 * Token hashes are never selected and only owner-scoped rows are returned.
 */
export async function getAllResourceShares(): Promise<SharedLinkListItem[]> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return [];

  const { data, error } = await supabase
    .from("resource_shares")
    .select("id, resource_id, expires_at, revoked_at, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    if (isMissingSharingStorageError(error)) return [];
    throw new Error(`getAllResourceShares failed: ${error.message}`);
  }

  const shares = ((data ?? []) as unknown as ShareRow[]).map(mapShareRow);
  if (shares.length === 0) return [];

  const resourceIds = Array.from(new Set(shares.map((share) => share.resourceId)));
  const { data: resourceRows, error: resourceError } = await supabase
    .from("resources")
    .select("id, title, original_url")
    .eq("user_id", userId)
    .in("id", resourceIds);

  if (resourceError) {
    throw new Error(`getAllResourceShares resources failed: ${resourceError.message}`);
  }

  const titles = new Map<string, string>();
  for (const row of (resourceRows ?? []) as {
    id: string;
    title: string | null;
    original_url: string;
  }[]) {
    titles.set(row.id, row.title?.trim() || fallbackTitleFromUrl(row.original_url));
  }

  return shares.map((share) => ({
    ...share,
    resourceTitle: titles.get(share.resourceId) ?? "Untitled resource",
  }));
}
