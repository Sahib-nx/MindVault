"use server";

import { revalidatePath } from "next/cache";

import { loadMoreRediscovery, type LoadMoreRediscoveryResult } from "@/features/rediscover/queries";
import {
  loadMoreRediscoveryInputSchema,
  rediscoveryResourceInputSchema,
} from "@/features/rediscover/schemas";
import { createClient } from "@/lib/supabase/server";

export type RediscoveryActionCode =
  "auth" | "invalid" | "not_found" | "forbidden" | "storage_not_ready" | "database_error";

export interface RediscoveryActionResult<T = null> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: RediscoveryActionCode;
}

const SESSION_ERROR = "Your session has ended. Sign in again and retry.";
const GENERIC_ERROR = "Could not update rediscovery. Try again.";
const STORAGE_ERROR =
  "Rediscovery feedback is not set up yet. Apply the latest database migration and try again.";

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function getAuthContext(): Promise<{ supabase: Supabase; userId: string } | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    const userId = data?.claims?.sub;
    if (error || !userId) return null;
    return { supabase, userId };
  } catch {
    return null;
  }
}

function mapFeedbackError(
  error: {
    code?: string | null;
    message?: string | null;
  } | null,
): { code: RediscoveryActionCode; error: string } {
  const code = error?.code ?? "";
  if (code === "42P01" || code === "PGRST205" || code === "42883") {
    return { code: "storage_not_ready", error: STORAGE_ERROR };
  }
  if (code === "23503") {
    return { code: "not_found", error: "This resource is no longer in your library." };
  }
  if (code === "42501") {
    return {
      code: "forbidden",
      error: "You can only change rediscovery feedback for resources in your own library.",
    };
  }
  return { code: "database_error", error: GENERIC_ERROR };
}

function refreshRediscovery() {
  revalidatePath("/", "layout");
}

async function upsertFeedback(
  resourceId: string,
  payload: { dismissed_at?: string; revisited_at?: string },
): Promise<RediscoveryActionResult> {
  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const { data, error } = await auth.supabase
    .from("resource_feedback")
    .upsert(
      {
        user_id: auth.userId,
        resource_id: resourceId,
        ...payload,
      },
      { onConflict: "user_id,resource_id" },
    )
    .select("resource_id")
    .maybeSingle();

  if (error) return { ok: false, ...mapFeedbackError(error) };
  if (!data) {
    return { ok: false, code: "not_found", error: "This resource is no longer in your library." };
  }

  refreshRediscovery();
  return { ok: true, data: null };
}

/**
 * Persists a dismissal for the signed-in user. Only the feedback row is
 * written; the underlying resource is never modified, archived or deleted.
 */
export async function dismissRecommendationAction(input: {
  resourceId: string;
}): Promise<RediscoveryActionResult> {
  const parsed = rediscoveryResourceInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid",
      error: parsed.error.issues[0]?.message ?? "Invalid resource id.",
    };
  }
  return upsertFeedback(parsed.data.resourceId, { dismissed_at: new Date().toISOString() });
}

/**
 * Marks a resource as revisited for rediscovery purposes. This is explicit
 * user feedback, not a detail view: resource_views and resources stay
 * untouched, and the item is hidden from rediscovery for 14 days by SQL.
 */
export async function markResourceRevisitedAction(input: {
  resourceId: string;
}): Promise<RediscoveryActionResult> {
  const parsed = rediscoveryResourceInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid",
      error: parsed.error.issues[0]?.message ?? "Invalid resource id.",
    };
  }
  return upsertFeedback(parsed.data.resourceId, { revisited_at: new Date().toISOString() });
}

/** Loads one bounded next page of a rediscovery section. */
export async function loadMoreRediscoveryAction(input: {
  section: string;
  offset: number;
  limit?: number;
  excludeIds?: string[];
}): Promise<RediscoveryActionResult<LoadMoreRediscoveryResult>> {
  const parsed = loadMoreRediscoveryInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid",
      error: parsed.error.issues[0]?.message ?? "Could not load more items.",
    };
  }

  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  try {
    const data = await loadMoreRediscovery({
      section: parsed.data.section,
      offset: parsed.data.offset,
      limit: parsed.data.limit,
      excludeIds: parsed.data.excludeIds,
    });
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      code: "database_error",
      error: "Could not load more rediscovery items. Try again.",
    };
  }
}
