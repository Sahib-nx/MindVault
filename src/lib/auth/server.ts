import "server-only";

import { cache } from "react";

import { createClient } from "@/lib/supabase/server";
import type { AppUser } from "@/types";

interface ProfileRow {
  display_name: string | null;
  avatar_url: string | null;
}

export interface VerifiedSessionClaims {
  userId: string;
  email: string;
}

/**
 * Request-scoped verified session claims using React `cache()`.
 *
 * Deduplicates `supabase.auth.getClaims()` within a single server render pass
 * without ever caching auth state across requests or users.
 */
export const getVerifiedSessionClaims = cache(async (): Promise<VerifiedSessionClaims | null> => {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    const claims = data?.claims;
    if (error || !claims?.sub) return null;
    return {
      userId: claims.sub,
      email: typeof claims.email === "string" ? claims.email : "",
    };
  } catch {
    return null;
  }
});

/**
 * Returns the authenticated user for the current request, or null.
 *
 * Reuses `getVerifiedSessionClaims()` so layout and page loaders share one
 * verified token check per render. Display name and avatar come from the
 * user's own profile row (protected by RLS).
 */
export const getCurrentUser = cache(async (): Promise<AppUser | null> => {
  const session = await getVerifiedSessionClaims();
  if (!session) return null;

  const { userId, email } = session;
  let displayName = "";
  let avatarUrl: string | null = null;

  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from("profiles")
      .select("display_name, avatar_url")
      .eq("id", userId)
      .maybeSingle();
    const profile = data as unknown as ProfileRow | null;
    displayName = profile?.display_name?.trim() ?? "";
    avatarUrl = profile?.avatar_url ?? null;
  } catch {
    // Profile lookup is a display concern only. Fall back to the email.
  }

  if (!displayName) {
    displayName = email.split("@")[0] || "MindVault user";
  }

  return { id: userId, email, displayName, avatarUrl };
});
