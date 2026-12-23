"use server";

import { revalidatePath } from "next/cache";

import {
  createHighlightInputSchema,
  highlightIdInputSchema,
  updateHighlightInputSchema,
  type CreateHighlightInput,
  type UpdateHighlightInput,
} from "@/features/highlights/schemas";
import { mapHighlightRow, type Highlight } from "@/features/highlights/queries";
import { createClient } from "@/lib/supabase/server";

export interface HighlightActionResult<T = null> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: "auth" | "invalid" | "not_found" | "database_error";
}

const HIGHLIGHT_COLUMNS =
  "id, text, annotation, color, resource_id, created_at, updated_at, resources(title), highlight_tags(tags(name))";

const SESSION_ERROR = "Your session has ended. Sign in again.";
const GENERIC_ERROR = "Could not save the highlight. Try again.";

async function getAuthContext() {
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

function normaliseTags(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const value of raw) {
    const name = value.trim().replace(/\s+/g, " ").slice(0, 40);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(name);
  }
  return tags.slice(0, 12);
}

async function ensureTagIds(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  rawTags: readonly string[],
): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  const names = normaliseTags(rawTags);
  if (names.length === 0) return { ok: true, ids: [] };

  const load = async () => {
    const { data, error } = await supabase.from("tags").select("id, name").eq("user_id", userId);
    if (error) throw error;
    return new Map(
      ((data ?? []) as { id: string; name: string }[]).map((row) => [
        row.name.trim().toLowerCase(),
        row.id,
      ]),
    );
  };

  let existing: Map<string, string>;
  try {
    existing = await load();
  } catch {
    return { ok: false, error: "Could not save the tags. Try again." };
  }

  const ids: string[] = [];
  for (const name of names) {
    const found = existing.get(name.toLowerCase());
    if (found) {
      ids.push(found);
      continue;
    }
    const { data, error } = await supabase
      .from("tags")
      .insert({ user_id: userId, name })
      .select("id")
      .single();
    if (!error && data?.id) {
      existing.set(name.toLowerCase(), data.id as string);
      ids.push(data.id as string);
      continue;
    }
    if (error && (error as { code?: string }).code === "23505") {
      try {
        const refreshed = await load();
        const raced = refreshed.get(name.toLowerCase());
        if (raced) {
          ids.push(raced);
          continue;
        }
      } catch {
        // fall through
      }
    }
    return { ok: false, error: "Could not save the tags. Try again." };
  }
  return { ok: true, ids };
}

async function replaceHighlightTags(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  highlightId: string,
  tagIds: string[],
): Promise<string | null> {
  const { error: clearError } = await supabase
    .from("highlight_tags")
    .delete()
    .eq("highlight_id", highlightId)
    .eq("user_id", userId);
  if (clearError) return "Could not update the highlight tags. Try again.";

  if (tagIds.length > 0) {
    const { error } = await supabase
      .from("highlight_tags")
      .insert(
        tagIds.map((tagId) => ({ highlight_id: highlightId, tag_id: tagId, user_id: userId })),
      );
    if (error) {
      if ((error as { code?: string }).code === "42501") {
        return "You can only use tags from your own library.";
      }
      return "Could not update the highlight tags. Try again.";
    }
  }
  return null;
}

function revalidateHighlights(resourceId?: string) {
  revalidatePath("/highlights", "layout");
  revalidatePath("/rediscover");
  if (resourceId) revalidatePath(`/resources/${resourceId}`);
}

function errorMessage(error: unknown, fallback: string): string {
  const code = (error as { code?: string } | null)?.code;
  if (code === "42501") return "You can only use resources from your own library.";
  if (code === "23503") return "That resource is no longer in your library.";
  if (code === "42P01" || code === "PGRST205") {
    return "Highlights are not set up yet. Apply the Phase 7 migration in Supabase and try again.";
  }
  return fallback;
}

export async function createHighlightAction(
  input: CreateHighlightInput,
): Promise<HighlightActionResult<Highlight>> {
  const parsed = createHighlightInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "invalid", error: parsed.error.issues[0]?.message };
  }
  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const { data, error } = await auth.supabase
    .from("highlights")
    .insert({
      user_id: auth.userId,
      resource_id: parsed.data.resourceId,
      text: parsed.data.text,
      annotation: parsed.data.annotation || null,
      color: parsed.data.color ?? "amber",
    })
    .select(HIGHLIGHT_COLUMNS)
    .single();

  if (error || !data) {
    return { ok: false, code: "database_error", error: errorMessage(error, GENERIC_ERROR) };
  }

  const highlightId = (data as { id: string }).id;
  const tags = await ensureTagIds(auth.supabase, auth.userId, parsed.data.tags ?? []);
  if (!tags.ok) return { ok: false, code: "database_error", error: tags.error };
  const tagError = await replaceHighlightTags(auth.supabase, auth.userId, highlightId, tags.ids);
  if (tagError) return { ok: false, code: "database_error", error: tagError };

  revalidateHighlights(parsed.data.resourceId);
  return { ok: true, data: mapHighlightRow(data as never) };
}

export async function updateHighlightAction(
  input: UpdateHighlightInput,
): Promise<HighlightActionResult<Highlight>> {
  const parsed = updateHighlightInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "invalid", error: parsed.error.issues[0]?.message };
  }
  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const { data, error } = await auth.supabase
    .from("highlights")
    .update({
      text: parsed.data.text,
      annotation: parsed.data.annotation || null,
      color: parsed.data.color,
    })
    .eq("id", parsed.data.id)
    .eq("user_id", auth.userId)
    .select(HIGHLIGHT_COLUMNS)
    .maybeSingle();

  if (error) {
    return { ok: false, code: "database_error", error: errorMessage(error, GENERIC_ERROR) };
  }
  if (!data) return { ok: false, code: "not_found", error: "This highlight no longer exists." };

  const tags = await ensureTagIds(auth.supabase, auth.userId, parsed.data.tags);
  if (!tags.ok) return { ok: false, code: "database_error", error: tags.error };
  const tagError = await replaceHighlightTags(auth.supabase, auth.userId, parsed.data.id, tags.ids);
  if (tagError) return { ok: false, code: "database_error", error: tagError };

  revalidateHighlights((data as { resource_id: string }).resource_id);
  return { ok: true, data: mapHighlightRow(data as never) };
}

export async function deleteHighlightAction(input: { id: string }): Promise<HighlightActionResult> {
  const parsed = highlightIdInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid", error: "Invalid highlight id." };

  const auth = await getAuthContext();
  if (!auth) return { ok: false, code: "auth", error: SESSION_ERROR };

  const { data, error } = await auth.supabase
    .from("highlights")
    .delete()
    .eq("id", parsed.data.id)
    .eq("user_id", auth.userId)
    .select("id, resource_id")
    .maybeSingle();

  if (error) {
    return { ok: false, code: "database_error", error: errorMessage(error, GENERIC_ERROR) };
  }
  if (!data) return { ok: false, code: "not_found", error: "This highlight no longer exists." };

  revalidateHighlights((data as { resource_id: string }).resource_id);
  return { ok: true };
}
