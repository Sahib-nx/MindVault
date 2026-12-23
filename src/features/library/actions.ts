"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { processEmbeddingJobsForUser } from "@/lib/embeddings/embedding-worker";
import { processEnrichmentJobsForUser } from "@/lib/enrichment/enrichment-worker";
import { processThumbnailJobsForUser } from "@/lib/thumbnails/thumbnail-worker";
import { createClient } from "@/lib/supabase/server";
import {
  fallbackTitleFromUrl,
  detectPlatform,
  inferResourceType,
  parseResourceUrl,
} from "@/lib/url";
import { sanitizeTagNames } from "@/features/library/tag-utils";
import { GENERIC_ACTION_ERROR, SESSION_ERROR, mapDbError } from "@/features/library/errors";
import {
  collectionIdInputSchema,
  createCollectionInputSchema,
  resourceIdInputSchema,
  resourceListInputSchema,
  saveResourceInputSchema,
  setStatusInputSchema,
  toggleFavoriteInputSchema,
  updateCollectionInputSchema,
  updateResourceInputSchema,
  type CreateCollectionInput,
  type UpdateCollectionInput,
  type UpdateResourceInput,
  type SaveResourceInput,
} from "@/features/library/schemas";
import type { ActionResult, ResourceListInput, ResourceListResult } from "@/features/library/types";
import { listResources } from "@/features/library/queries";

type Supabase = Awaited<ReturnType<typeof createClient>>;

interface AuthContext {
  supabase: Supabase;
  userId: string;
}

async function getAuthContext(): Promise<AuthContext | null> {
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

function authError<T>(): ActionResult<T> {
  return { ok: false, error: SESSION_ERROR, code: "auth" };
}

function refreshLibrary() {
  // Used only when collections/tags or total resource membership changes.
  revalidatePath("/", "layout");
}

function refreshResourceState(resourceId: string) {
  // Targeted invalidation for status/favorite/enrichment changes that do not
  // alter the global collections/tags lists loaded in (app)/layout.tsx.
  revalidatePath("/");
  revalidatePath("/resources");
  revalidatePath(`/resources/${resourceId}`);
  revalidatePath("/favorites");
  revalidatePath("/unread");
  revalidatePath("/learning");
  revalidatePath("/completed");
  revalidatePath("/archive");
  revalidatePath("/recently-saved");
  revalidatePath("/rediscover");
}

/**
 * Best-effort background embedding processing after the response is sent.
 * Saving/updating never awaits an embedding provider call; durable jobs in
 * Postgres cover retries, stale locks and missed runs.
 */
function scheduleEmbeddingProcessing(userId: string) {
  try {
    after(async () => {
      try {
        await processEmbeddingJobsForUser(userId, { limit: 5 });
      } catch {
        // Jobs stay queued and are picked up by the next action or worker run.
      }
    });
  } catch {
    // Outside a request scope (for example in a test); durable jobs remain.
  }
}

/**
 * Best-effort background AI organization after the response is sent.
 * Saving never waits for extraction or a provider call. Durable enrichment
 * jobs in Postgres cover retries, stale locks and missed runs.
 */
function scheduleEnrichmentProcessing(userId: string) {
  try {
    after(async () => {
      try {
        await processEnrichmentJobsForUser(userId, { limit: 3 });
      } catch {
        // Jobs stay queued and are picked up by the next action or worker run.
      }
    });
  } catch {
    // Outside a request scope (for example in a test); durable jobs remain.
  }
}

/**
 * Best-effort low-priority thumbnail processing after the response is sent.
 * Saving a resource never waits for thumbnail discovery, downloading or
 * resizing. Works independently of AI providers and credentials.
 */
function scheduleThumbnailProcessing(userId: string) {
  try {
    after(async () => {
      try {
        await processThumbnailJobsForUser(userId, { limit: 2 });
      } catch {
        // Cards immediately show Level 2/3 local fallbacks; jobs remain queued.
      }
    });
  } catch {
    // Outside a request scope (for example in a test); durable jobs remain.
  }
}

/** Reconciles user-edited link sets without deleting unrelated manual links. */
async function syncResourceLinks(
  supabase: Supabase,
  userId: string,
  resourceId: string,
  table: "resource_collections" | "resource_tags",
  idColumn: "collection_id" | "tag_id",
  desiredIds: readonly string[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  const desired = new Set(desiredIds);
  const { data, error } = await supabase
    .from(table)
    .select(idColumn)
    .eq("resource_id", resourceId)
    .eq("user_id", userId);
  if (error) {
    return { ok: false, error: mapDbError(error as { code?: string; message?: string }) };
  }
  const existing = new Set(
    ((data ?? []) as Record<string, string | null>[])
      .map((row) => row[idColumn])
      .filter((id): id is string => Boolean(id)),
  );
  const toInsert = Array.from(desired).filter((id) => !existing.has(id));
  const toDelete = Array.from(existing).filter((id) => !desired.has(id));

  if (toInsert.length > 0) {
    const { error: insertError } = await supabase.from(table).insert(
      toInsert.map((id) => ({
        resource_id: resourceId,
        [idColumn]: id,
        user_id: userId,
        source: "manual",
      })),
    );
    if (insertError) {
      return {
        ok: false,
        error: replaceLinksErrorMessage((insertError as { code?: string }).code),
      };
    }
  }

  if (toDelete.length > 0) {
    const { error: deleteError } = await supabase
      .from(table)
      .delete()
      .eq("resource_id", resourceId)
      .eq("user_id", userId)
      .in(idColumn, toDelete);
    if (deleteError) {
      return { ok: false, error: mapDbError(deleteError as { code?: string; message?: string }) };
    }
  }

  return { ok: true };
}

/**
 * Finds or creates the user's tags. Names are normalized first, so
 * "React", " react " and "REACT" all map to one tag. The database unique
 * index on (user_id, lower(btrim(name))) is the final guard against races.
 */
async function ensureTagIds(
  supabase: Supabase,
  userId: string,
  rawTags: readonly string[],
): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  const names = sanitizeTagNames(rawTags);
  if (names.length === 0) return { ok: true, ids: [] };

  const loadExisting = async () => {
    const { data, error } = await supabase.from("tags").select("id, name").eq("user_id", userId);
    if (error) throw error;
    const map = new Map<string, string>();
    for (const row of (data ?? []) as { id: string; name: string }[]) {
      map.set(sanitizeTagNames([row.name], 1)[0] ?? row.name.trim().toLowerCase(), row.id);
    }
    return map;
  };

  let existing: Map<string, string>;
  try {
    existing = await loadExisting();
  } catch (error) {
    return { ok: false, error: mapDbError(error as { code?: string; message?: string }) };
  }

  const ids: string[] = [];
  for (const name of names) {
    const found = existing.get(name);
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
      existing.set(name, data.id as string);
      ids.push(data.id as string);
      continue;
    }

    if (error && (error as { code?: string }).code === "23505") {
      // Another request created the same tag between the read and the insert.
      try {
        const refreshed = await loadExisting();
        const raced = refreshed.get(name);
        if (raced) {
          ids.push(raced);
          continue;
        }
      } catch {
        // Fall through to the safe error below.
      }
    }

    return {
      ok: false,
      error: error
        ? mapDbError(error as { code?: string; message?: string })
        : "Could not save the tags. Try again.",
    };
  }

  return { ok: true, ids };
}

function replaceLinksErrorMessage(code: string | undefined): string {
  if (code === "42501") {
    return "You can only use collections and tags from your own library.";
  }
  if (code === "23503") {
    return "One of the selected collections or tags is no longer in your library.";
  }
  return GENERIC_ACTION_ERROR;
}

function duplicateResourceResult(existing: {
  id: string;
  title: string | null;
  original_url: string;
}): ActionResult<{ id: string; title: string }> {
  return {
    ok: false,
    code: "duplicate",
    error: "You already saved this link.",
    existing: {
      id: existing.id,
      title: existing.title?.trim() || fallbackTitleFromUrl(existing.original_url),
      url: existing.original_url,
    },
  };
}

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

export async function saveResourceAction(
  input: SaveResourceInput,
): Promise<ActionResult<{ id: string; title: string }>> {
  const parsed = saveResourceInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid",
      error: parsed.error.issues[0]?.message ?? "Check the form and try again.",
    };
  }

  const urlResult = parseResourceUrl(parsed.data.url);
  if (!urlResult.ok) {
    return { ok: false, code: "invalid", error: urlResult.error };
  }

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;

  // Duplicate check, scoped to this user through the verified session and RLS.
  const { data: duplicate, error: duplicateError } = await supabase
    .from("resources")
    .select("id, title, original_url")
    .eq("user_id", userId)
    .eq("normalized_url", urlResult.normalized)
    .limit(1)
    .maybeSingle();

  if (duplicateError) {
    return {
      ok: false,
      error: mapDbError(duplicateError as { code?: string; message?: string }),
    };
  }
  if (duplicate) {
    return duplicateResourceResult(
      duplicate as { id: string; title: string | null; original_url: string },
    );
  }

  const collectionId = parsed.data.collectionId ?? null;
  if (collectionId) {
    const { data: collection } = await supabase
      .from("collections")
      .select("id")
      .eq("id", collectionId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!collection) {
      return { ok: false, code: "invalid", error: "Choose a collection from your library." };
    }
  }

  const tagNames = sanitizeTagNames(parsed.data.tags ?? []);
  const title = parsed.data.title?.trim() || fallbackTitleFromUrl(urlResult.normalized);
  const type = parsed.data.type ?? inferResourceType(urlResult.normalized);
  const platform = detectPlatform(urlResult.normalized);
  const description = parsed.data.description?.trim() || null;
  const userTitle = Boolean(parsed.data.title?.trim());
  const userDescription = Boolean(description);
  const userType = parsed.data.type !== undefined;
  const userTags = tagNames.length > 0;
  const userCollection = collectionId !== null;

  const { data: inserted, error: insertError } = await supabase
    .from("resources")
    .insert({
      user_id: userId,
      original_url: urlResult.original,
      normalized_url: urlResult.normalized,
      title,
      description,
      platform,
      resource_type: type,
      status: "unread",
      capture_source: parsed.data.captureSource ?? "manual",
      title_locked: userTitle,
      description_locked: userDescription,
      type_locked: userType,
      tags_locked: userTags,
      collections_locked: userCollection,
    })
    .select("id, title")
    .single();

  if (insertError) {
    // A concurrent save can pass the pre-insert check and then lose the race
    // against the unique partial index on (user_id, normalized_url). Re-read
    // the winner through the same user-scoped query and report it as duplicate.
    if ((insertError as { code?: string }).code === "23505") {
      const { data: existing, error: existingError } = await supabase
        .from("resources")
        .select("id, title, original_url")
        .eq("user_id", userId)
        .eq("normalized_url", urlResult.normalized)
        .limit(1)
        .maybeSingle();
      if (!existingError && existing) {
        return duplicateResourceResult(
          existing as { id: string; title: string | null; original_url: string },
        );
      }
    }
    return {
      ok: false,
      error: mapDbError(insertError as { code?: string; message?: string }),
    };
  }
  if (!inserted) {
    return { ok: false, error: GENERIC_ACTION_ERROR };
  }

  const resourceId = inserted.id as string;

  const cleanup = async () => {
    try {
      await supabase.from("resources").delete().eq("id", resourceId).eq("user_id", userId);
    } catch {
      // Best effort. The user can delete the resource from the library.
    }
  };

  const tags = await ensureTagIds(supabase, userId, tagNames);
  if (!tags.ok) {
    await cleanup();
    return { ok: false, code: "invalid", error: tags.error };
  }

  if (tags.ids.length > 0) {
    const { error: tagLinkError } = await supabase.from("resource_tags").insert(
      tags.ids.map((tagId) => ({
        resource_id: resourceId,
        tag_id: tagId,
        user_id: userId,
        source: "manual",
      })),
    );
    if (tagLinkError) {
      await cleanup();
      return {
        ok: false,
        error: replaceLinksErrorMessage((tagLinkError as { code?: string }).code),
      };
    }
  }

  if (collectionId) {
    const { error: collectionLinkError } = await supabase.from("resource_collections").insert({
      resource_id: resourceId,
      collection_id: collectionId,
      user_id: userId,
      source: "manual",
    });
    if (collectionLinkError) {
      await cleanup();
      return {
        ok: false,
        error: replaceLinksErrorMessage((collectionLinkError as { code?: string }).code),
      };
    }
  }

  scheduleEmbeddingProcessing(userId);
  scheduleEnrichmentProcessing(userId);
  scheduleThumbnailProcessing(userId);
  refreshLibrary();
  return { ok: true, data: { id: resourceId, title } };
}

export async function updateResourceAction(input: UpdateResourceInput): Promise<ActionResult> {
  const parsed = updateResourceInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid",
      error: parsed.error.issues[0]?.message ?? "Check the form and try again.",
    };
  }

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;
  const data = parsed.data;

  const { data: current, error: currentError } = await supabase
    .from("resources")
    .select("id, original_url")
    .eq("id", data.id)
    .eq("user_id", userId)
    .maybeSingle();

  if (currentError) {
    return {
      ok: false,
      error: mapDbError(currentError as { code?: string; message?: string }),
    };
  }
  if (!current) {
    return { ok: false, code: "not_found", error: "This resource is no longer in your library." };
  }

  const collectionIds = Array.from(new Set(data.collectionIds));
  if (collectionIds.length > 0) {
    const { data: owned, error: ownedError } = await supabase
      .from("collections")
      .select("id")
      .eq("user_id", userId)
      .in("id", collectionIds);
    if (ownedError) {
      return {
        ok: false,
        error: mapDbError(ownedError as { code?: string; message?: string }),
      };
    }
    if ((owned ?? []).length !== collectionIds.length) {
      return {
        ok: false,
        code: "forbidden",
        error: "You can only use collections from your own library.",
      };
    }
  }

  const tags = await ensureTagIds(supabase, userId, data.tags);
  if (!tags.ok) {
    return { ok: false, code: "invalid", error: tags.error };
  }

  const originalUrl = (current as { original_url: string }).original_url;
  const title = data.title.trim() || fallbackTitleFromUrl(originalUrl);

  const updatePayload: Record<string, unknown> = {
    title,
    description: data.description.trim() || null,
    resource_type: data.type,
    status: data.status,
    // Saving the edit form confirms the user's values, so AI enrichment must
    // never overwrite these fields or silently change the chosen links.
    title_locked: true,
    description_locked: true,
    type_locked: true,
    tags_locked: true,
    collections_locked: true,
  };
  if (typeof data.favorite === "boolean") {
    updatePayload.is_favorite = data.favorite;
  }

  const { data: updated, error: updateError } = await supabase
    .from("resources")
    .update(updatePayload)
    .eq("id", data.id)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (updateError) {
    return {
      ok: false,
      error: mapDbError(updateError as { code?: string; message?: string }),
    };
  }
  if (!updated) {
    return { ok: false, code: "not_found", error: "This resource is no longer in your library." };
  }

  // Reconcile collection links. Links the user kept are preserved; removed
  // links are deleted explicitly and new ones are stored as manual.
  const collectionsSync = await syncResourceLinks(
    supabase,
    userId,
    data.id,
    "resource_collections",
    "collection_id",
    collectionIds,
  );
  if (!collectionsSync.ok) {
    return { ok: false, error: collectionsSync.error };
  }

  // Reconcile tag links the same way. AI-owned links are never silently
  // removed by enrichment; only this explicit user edit can remove them.
  const tagsSync = await syncResourceLinks(
    supabase,
    userId,
    data.id,
    "resource_tags",
    "tag_id",
    tags.ids,
  );
  if (!tagsSync.ok) {
    return { ok: false, error: tagsSync.error };
  }

  // An edit can make an in-flight enrichment job stale; completion requeues
  // that job, so schedule a bounded enrichment batch alongside embeddings.
  scheduleEmbeddingProcessing(userId);
  scheduleEnrichmentProcessing(userId);
  refreshLibrary();
  return { ok: true, data: null };
}

/**
 * Explicit retry for one resource's AI organization. The database checks
 * ownership, active provider and credential state before queueing; the actual
 * provider call still runs in the background after the response.
 */
export async function retryResourceEnrichmentAction(
  id: string,
): Promise<ActionResult<{ status: "queued" | "waiting_for_ai" }>> {
  const parsed = resourceIdInputSchema.safeParse({ id });
  if (!parsed.success) return { ok: false, code: "invalid", error: GENERIC_ACTION_ERROR };

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;

  const { data, error } = await supabase.rpc("enqueue_my_resource_enrichment", {
    p_resource_id: parsed.data.id,
  });
  if (error) {
    if ((error as { code?: string }).code === "PGRST202") {
      return {
        ok: false,
        code: "invalid",
        error:
          "AI enrichment is not set up yet. Apply the latest database migration and try again.",
      };
    }
    return { ok: false, error: mapDbError(error as { code?: string; message?: string }) };
  }

  const outcome = typeof data === "string" ? data : "queued";
  if (outcome === "not_found") {
    return { ok: false, code: "not_found", error: "This resource is no longer in your library." };
  }

  refreshResourceState(parsed.data.id);
  if (outcome === "waiting_for_ai") {
    return { ok: true, data: { status: "waiting_for_ai" } };
  }
  scheduleEnrichmentProcessing(userId);
  return { ok: true, data: { status: "queued" } };
}

export async function toggleFavoriteAction(input: {
  id: string;
  favorite: boolean;
}): Promise<ActionResult> {
  const parsed = toggleFavoriteInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid", error: GENERIC_ACTION_ERROR };

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;

  const { data, error } = await supabase
    .from("resources")
    .update({ is_favorite: parsed.data.favorite })
    .eq("id", parsed.data.id)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (error) {
    return { ok: false, error: mapDbError(error as { code?: string; message?: string }) };
  }
  if (!data) {
    return { ok: false, code: "not_found", error: "This resource is no longer in your library." };
  }

  refreshResourceState(parsed.data.id);
  return { ok: true, data: null };
}

export async function setResourceStatusAction(input: {
  id: string;
  status: string;
}): Promise<ActionResult> {
  const parsed = setStatusInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid", error: GENERIC_ACTION_ERROR };

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;

  const { data, error } = await supabase
    .from("resources")
    .update({ status: parsed.data.status })
    .eq("id", parsed.data.id)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (error) {
    return { ok: false, error: mapDbError(error as { code?: string; message?: string }) };
  }
  if (!data) {
    return { ok: false, code: "not_found", error: "This resource is no longer in your library." };
  }

  refreshResourceState(parsed.data.id);
  return { ok: true, data: null };
}

export async function archiveResourceAction(id: string): Promise<ActionResult> {
  return setResourceStatusAction({ id, status: "archived" });
}

export async function restoreResourceAction(id: string): Promise<ActionResult> {
  return setResourceStatusAction({ id, status: "unread" });
}

export async function deleteResourceAction(id: string): Promise<ActionResult> {
  const parsed = resourceIdInputSchema.safeParse({ id });
  if (!parsed.success) return { ok: false, code: "invalid", error: GENERIC_ACTION_ERROR };

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;

  const { data, error } = await supabase
    .from("resources")
    .delete()
    .eq("id", parsed.data.id)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (error) {
    return { ok: false, error: mapDbError(error as { code?: string; message?: string }) };
  }
  if (!data) {
    return { ok: false, code: "not_found", error: "This resource is no longer in your library." };
  }

  refreshLibrary();
  return { ok: true, data: null };
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

export async function createCollectionAction(
  input: CreateCollectionInput,
): Promise<ActionResult<{ id: string; name: string }>> {
  const parsed = createCollectionInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid",
      error: parsed.error.issues[0]?.message ?? "Check the form and try again.",
    };
  }

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;
  const data = parsed.data;

  const { data: existingCollections, error: existingError } = await supabase
    .from("collections")
    .select("id, name")
    .eq("user_id", userId);
  if (existingError) {
    return { ok: false, error: mapDbError(existingError as { code?: string; message?: string }) };
  }

  const nameKey = data.name.trim().toLowerCase();
  const duplicate = ((existingCollections ?? []) as { id: string; name: string }[]).some(
    (collection) => collection.name.trim().toLowerCase() === nameKey,
  );
  if (duplicate) {
    return {
      ok: false,
      code: "conflict",
      error: "A collection with this name already exists.",
    };
  }

  if (data.parentId) {
    const parentExists = ((existingCollections ?? []) as { id: string }[]).some(
      (collection) => collection.id === data.parentId,
    );
    if (!parentExists) {
      return {
        ok: false,
        code: "forbidden",
        error: "The parent collection was not found in your library.",
      };
    }
  }

  const { data: inserted, error: insertError } = await supabase
    .from("collections")
    .insert({
      user_id: userId,
      name: data.name.trim(),
      description: data.description?.trim() || null,
      icon: data.icon ?? "sparkles",
      color: data.color ?? "indigo",
      parent_collection_id: data.parentId ?? null,
    })
    .select("id, name")
    .single();

  if (insertError || !inserted) {
    return {
      ok: false,
      error: insertError
        ? mapDbError(insertError as { code?: string; message?: string })
        : GENERIC_ACTION_ERROR,
    };
  }

  refreshLibrary();
  return { ok: true, data: { id: inserted.id as string, name: inserted.name as string } };
}

export async function updateCollectionAction(input: UpdateCollectionInput): Promise<ActionResult> {
  const parsed = updateCollectionInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid",
      error: parsed.error.issues[0]?.message ?? "Check the form and try again.",
    };
  }

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;
  const data = parsed.data;

  const { data: collections, error: collectionsError } = await supabase
    .from("collections")
    .select("id, name")
    .eq("user_id", userId);
  if (collectionsError) {
    return {
      ok: false,
      error: mapDbError(collectionsError as { code?: string; message?: string }),
    };
  }

  const all = (collections ?? []) as { id: string; name: string }[];
  if (!all.some((collection) => collection.id === data.id)) {
    return { ok: false, code: "not_found", error: "This collection is no longer in your library." };
  }

  const nameKey = data.name.trim().toLowerCase();
  const duplicate = all.some(
    (collection) => collection.id !== data.id && collection.name.trim().toLowerCase() === nameKey,
  );
  if (duplicate) {
    return {
      ok: false,
      code: "conflict",
      error: "A collection with this name already exists.",
    };
  }

  const parentId = data.parentId ?? null;
  if (parentId && !all.some((collection) => collection.id === parentId)) {
    return {
      ok: false,
      code: "forbidden",
      error: "The parent collection was not found in your library.",
    };
  }

  const { data: updated, error: updateError } = await supabase
    .from("collections")
    .update({
      name: data.name.trim(),
      description: data.description?.trim() || null,
      parent_collection_id: parentId,
    })
    .eq("id", data.id)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (updateError) {
    return { ok: false, error: mapDbError(updateError as { code?: string; message?: string }) };
  }
  if (!updated) {
    return { ok: false, code: "not_found", error: "This collection is no longer in your library." };
  }

  // A rename changes the searchable collection name for linked resources and
  // queues refreshed embedding jobs via database triggers.
  scheduleEmbeddingProcessing(userId);
  refreshLibrary();
  return { ok: true, data: null };
}

export async function deleteCollectionAction(id: string): Promise<ActionResult> {
  const parsed = collectionIdInputSchema.safeParse({ id });
  if (!parsed.success) return { ok: false, code: "invalid", error: GENERIC_ACTION_ERROR };

  const auth = await getAuthContext();
  if (!auth) return authError();
  const { supabase, userId } = auth;

  // Links are removed by ON DELETE CASCADE. Resources themselves stay in the
  // library, and child collections move to the top level (ON DELETE SET NULL).
  const { data, error } = await supabase
    .from("collections")
    .delete()
    .eq("id", parsed.data.id)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();

  if (error) {
    return { ok: false, error: mapDbError(error as { code?: string; message?: string }) };
  }
  if (!data) {
    return { ok: false, code: "not_found", error: "This collection is no longer in your library." };
  }

  refreshLibrary();
  return { ok: true, data: null };
}

// ---------------------------------------------------------------------------
// Server-side resource list loading (filters, sort and pagination)
// ---------------------------------------------------------------------------

export async function loadResourcesAction(
  input: ResourceListInput,
): Promise<ActionResult<ResourceListResult>> {
  const parsed = resourceListInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "invalid", error: GENERIC_ACTION_ERROR };
  }

  const auth = await getAuthContext();
  if (!auth) return authError();

  try {
    const result = await listResources(
      parsed.data.filters,
      parsed.data.offset ?? 0,
      parsed.data.limit ?? 24,
    );
    return { ok: true, data: result };
  } catch (error) {
    return {
      ok: false,
      error: mapDbError({ message: error instanceof Error ? error.message : "" }),
    };
  }
}
