import "server-only";

import { createClient } from "@/lib/supabase/server";
import { getVerifiedSessionClaims } from "@/lib/auth/server";
import { isSafeThumbnailUrl } from "@/lib/thumbnails/thumbnail-url";
import { fallbackTitleFromUrl, detectPlatform } from "@/lib/url";
import type {
  CaptureSource,
  Collection,
  CollectionColorKey,
  CollectionIconKey,
  EnrichmentStatus,
  ExtractionStatus,
  Platform,
  Resource,
  ResourceStatus,
  ResourceType,
  Tag,
} from "@/types";
import type {
  CollectionDetailData,
  CollectionWithCount,
  OverviewData,
  ResourceFilters,
  ResourceListResult,
} from "@/features/library/types";
import { collectionColorKeys, collectionIconKeys } from "@/lib/resource-meta";

const RESOURCE_TYPES: ResourceType[] = ["video", "reel", "article", "pdf", "book", "course"];
const RESOURCE_STATUSES: ResourceStatus[] = ["unread", "learning", "completed", "archived"];
const PLATFORMS: Platform[] = ["youtube", "instagram", "website", "whatsapp", "document", "book"];
const CAPTURE_SOURCES: CaptureSource[] = ["manual", "quick_save", "share_target", "paste"];
const EXTRACTION_STATUSES: ExtractionStatus[] = [
  "not_requested",
  "pending",
  "processing",
  "ready",
  "failed",
  "skipped",
];
const ENRICHMENT_STATUSES: EnrichmentStatus[] = [
  "not_requested",
  "waiting_for_ai",
  "queued",
  "processing",
  "ready",
  "failed",
];

export const DEFAULT_PAGE_SIZE = 24;
export const RECENT_PAGE_SIZE = 8;

export interface ResourceRow {
  id: string;
  original_url: string;
  normalized_url: string | null;
  title: string | null;
  description: string | null;
  thumbnail_url: string | null;
  platform: string | null;
  resource_type: string;
  status: string;
  is_favorite: boolean;
  saved_at: string;
  updated_at: string;
  resource_collections?: { collection_id: string }[] | null;
  resource_tags?:
    { tag_id: string; tags?: { name: string | null } | { name: string | null }[] | null }[] | null;
  ai_summary?: string | null;
  capture_source?: string | null;
  title_locked?: boolean | null;
  description_locked?: boolean | null;
  type_locked?: boolean | null;
  tags_locked?: boolean | null;
  collections_locked?: boolean | null;
  extraction_status?: string | null;
  extraction_error_code?: string | null;
  enrichment_status?: string | null;
  enrichment_error_code?: string | null;
}

export interface CollectionRow {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  parent_collection_id: string | null;
  updated_at: string;
}

interface ProfileLikeError {
  message?: string;
}

function isResourceType(value: string): value is ResourceType {
  return (RESOURCE_TYPES as string[]).includes(value);
}

function isResourceStatus(value: string): value is ResourceStatus {
  return (RESOURCE_STATUSES as string[]).includes(value);
}

function normalizePlatform(value: string | null | undefined): Platform | null {
  if (!value) return null;
  return (PLATFORMS as string[]).includes(value) ? (value as Platform) : null;
}

function normalizeIcon(value: string | null | undefined): CollectionIconKey {
  return value && (collectionIconKeys as string[]).includes(value)
    ? (value as CollectionIconKey)
    : "sparkles";
}

function normalizeColor(value: string | null | undefined): CollectionColorKey {
  return value && (collectionColorKeys as string[]).includes(value)
    ? (value as CollectionColorKey)
    : "indigo";
}

function normalizeCaptureSource(value: string | null | undefined): CaptureSource {
  return value && (CAPTURE_SOURCES as string[]).includes(value)
    ? (value as CaptureSource)
    : "manual";
}

function normalizeExtractionStatus(value: string | null | undefined): ExtractionStatus {
  return value && (EXTRACTION_STATUSES as string[]).includes(value)
    ? (value as ExtractionStatus)
    : "not_requested";
}

function normalizeEnrichmentStatus(value: string | null | undefined): EnrichmentStatus {
  return value && (ENRICHMENT_STATUSES as string[]).includes(value)
    ? (value as EnrichmentStatus)
    : "not_requested";
}

function normalizeErrorCode(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return /^[a-z0-9_]{1,64}$/.test(trimmed) ? trimmed : null;
}

/** Maps a database resource row (with embedded links) to the UI model. */
export function mapResourceRow(row: ResourceRow): Resource {
  const collectionIds = Array.from(
    new Set(
      (row.resource_collections ?? [])
        .map((link) => link.collection_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const tags = Array.from(
    new Set(
      (row.resource_tags ?? [])
        .map((link) => {
          const tag = Array.isArray(link.tags) ? link.tags[0] : link.tags;
          return tag?.name ?? null;
        })
        .filter((name): name is string => Boolean(name)),
    ),
  ).sort((a, b) => a.localeCompare(b));

  const type: ResourceType = isResourceType(row.resource_type) ? row.resource_type : "article";
  const status: ResourceStatus = isResourceStatus(row.status) ? row.status : "unread";
  const platform = normalizePlatform(row.platform) ?? detectPlatform(row.original_url);
  const title = row.title?.trim() || fallbackTitleFromUrl(row.original_url);
  const thumbnail = isSafeThumbnailUrl(row.thumbnail_url) ? row.thumbnail_url : null;

  return {
    id: row.id,
    title,
    description: row.description ?? "",
    url: row.original_url,
    platform,
    type,
    collectionId: collectionIds[0] ?? null,
    collectionIds,
    tags,
    savedAt: row.saved_at,
    updatedAt: row.updated_at ?? row.saved_at,
    favorite: Boolean(row.is_favorite),
    status,
    progress: status === "completed" ? 100 : 0,
    thumbnail,
    aiSummary: row.ai_summary?.trim() || null,
    captureSource: normalizeCaptureSource(row.capture_source),
    enrichmentStatus: normalizeEnrichmentStatus(row.enrichment_status),
    enrichmentErrorCode: normalizeErrorCode(row.enrichment_error_code),
    extractionStatus: normalizeExtractionStatus(row.extraction_status),
    extractionErrorCode: normalizeErrorCode(row.extraction_error_code),
    titleLocked: Boolean(row.title_locked),
    descriptionLocked: Boolean(row.description_locked),
    typeLocked: Boolean(row.type_locked),
    tagsLocked: Boolean(row.tags_locked),
    collectionsLocked: Boolean(row.collections_locked),
  };
}

export function mapCollectionRow(row: CollectionRow): Collection {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? "",
    icon: normalizeIcon(row.icon),
    color: normalizeColor(row.color),
    parentId: row.parent_collection_id,
    updatedAt: row.updated_at,
  };
}

const RESOURCE_COLUMNS =
  "id, original_url, normalized_url, title, description, thumbnail_url, platform, resource_type, status, is_favorite, saved_at, updated_at, ai_summary, capture_source, title_locked, description_locked, type_locked, tags_locked, collections_locked, extraction_status, extraction_error_code, enrichment_status, enrichment_error_code";

function buildResourceSelect(filters: ResourceFilters): string {
  const collectionsSelect = filters.collectionId
    ? "resource_collections!inner(collection_id)"
    : "resource_collections(collection_id)";
  const tagsSelect = filters.tagId
    ? "resource_tags!inner(tag_id, tags(name))"
    : "resource_tags(tag_id, tags(name))";
  return `${RESOURCE_COLUMNS}, ${collectionsSelect}, ${tagsSelect}`;
}

function safeSearchTerm(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/[,()"\\%_]/g, " ")
    .replace(/\s+/g, " ")
    .slice(0, 100);
}

/** Server-side filtered, sorted and paginated resource query (RLS applies). */
export async function listResources(
  filters: ResourceFilters,
  offset = 0,
  limit = DEFAULT_PAGE_SIZE,
): Promise<ResourceListResult> {
  const [supabase, session] = await Promise.all([createClient(), getVerifiedSessionClaims()]);
  const userId = session?.userId;
  if (!userId) return { resources: [], total: 0 };

  const safeOffset = Math.max(0, Math.floor(offset));
  const safeLimit = Math.min(48, Math.max(1, Math.floor(limit)));
  const preset = filters.preset ?? "all";

  let query = supabase
    .from("resources")
    .select(buildResourceSelect(filters), { count: "exact" })
    .eq("user_id", userId);

  // Status: an explicit filter wins; otherwise it comes from the preset.
  if (filters.status && filters.status !== "all") {
    query =
      filters.status === "active"
        ? query.neq("status", "archived")
        : query.eq("status", filters.status);
  } else {
    switch (preset) {
      case "archive":
        query = query.eq("status", "archived");
        break;
      case "unread":
        query = query.eq("status", "unread");
        break;
      case "learning":
        query = query.eq("status", "learning");
        break;
      case "completed":
        query = query.eq("status", "completed");
        break;
      case "favorites":
        query = query.eq("is_favorite", true).neq("status", "archived");
        break;
      case "all":
      case "recent":
      default:
        query = query.neq("status", "archived");
        break;
    }
  }

  if (filters.favoritesOnly) {
    query = query.eq("is_favorite", true);
  }
  if (filters.type && filters.type !== "all") {
    query = query.eq("resource_type", filters.type);
  }
  if (filters.collectionId) {
    query = query.eq("resource_collections.collection_id", filters.collectionId);
  }
  if (filters.tagId) {
    query = query.eq("resource_tags.tag_id", filters.tagId);
  }

  const term = safeSearchTerm(filters.text);
  if (term) {
    const pattern = `%${term}%`;
    query = query.or(
      `title.ilike.${pattern},description.ilike.${pattern},original_url.ilike.${pattern}`,
    );
  }

  switch (filters.sort ?? (preset === "recent" ? "newest" : "newest")) {
    case "oldest":
      query = query.order("saved_at", { ascending: true }).order("id", { ascending: true });
      break;
    case "updated":
      query = query.order("updated_at", { ascending: false }).order("id", { ascending: false });
      break;
    case "title":
      query = query
        .order("title", { ascending: true, nullsFirst: false })
        .order("id", { ascending: true });
      break;
    case "newest":
    default:
      query = query.order("saved_at", { ascending: false }).order("id", { ascending: false });
      break;
  }

  const { data, count, error } = await query.range(safeOffset, safeOffset + safeLimit - 1);
  if (error) throw new Error(`listResources failed: ${error.message}`);

  const rows = (data ?? []) as unknown as ResourceRow[];
  return { resources: rows.map(mapResourceRow), total: count ?? rows.length };
}

/**
 * Lightweight picker query for dialogs/pages that only need resource ids and
 * titles (no joins, no description/metadata payloads).
 */
export async function listResourceOptions(limit = 100): Promise<{ id: string; title: string }[]> {
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
  const [supabase, session] = await Promise.all([createClient(), getVerifiedSessionClaims()]);
  const userId = session?.userId;
  if (!userId) return [];

  const { data, error } = await supabase
    .from("resources")
    .select("id, title, original_url")
    .eq("user_id", userId)
    .neq("status", "archived")
    .order("saved_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(safeLimit);
  if (error) throw new Error(`listResourceOptions failed: ${error.message}`);

  return ((data ?? []) as { id: string; title: string | null; original_url: string }[]).map(
    (row) => ({
      id: row.id,
      title: row.title?.trim() || fallbackTitleFromUrl(row.original_url),
    }),
  );
}

/** All collections owned by the signed-in user. */
export async function getCollections(): Promise<Collection[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("collections")
    .select("id, name, description, icon, color, parent_collection_id, updated_at")
    .order("name", { ascending: true });
  if (error) throw new Error(`getCollections failed: ${error.message}`);
  return ((data ?? []) as unknown as CollectionRow[]).map(mapCollectionRow);
}

/** All tags owned by the signed-in user. */
export async function getTags(): Promise<Tag[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tags")
    .select("id, name")
    .order("name", { ascending: true });
  if (error) throw new Error(`getTags failed: ${error.message}`);
  return ((data ?? []) as unknown as Tag[]).map((tag) => ({ id: tag.id, name: tag.name }));
}

/**
 * Hydrates search result ids into full resources in one query using the
 * caller's RLS-scoped client. Only rows owned by the verified session are
 * returned; ordering is applied by the caller.
 */
export async function getResourcesByIds(
  ids: string[],
  existingClient?: Awaited<ReturnType<typeof createClient>>,
): Promise<Resource[]> {
  const unique = Array.from(
    new Set(ids.filter((id) => typeof id === "string" && id.length > 0)),
  ).slice(0, 48);
  if (unique.length === 0) return [];

  const supabase = existingClient ?? (await createClient());
  const session = existingClient ? null : await getVerifiedSessionClaims();
  const userId = session?.userId ?? (await supabase.auth.getClaims()).data?.claims?.sub;
  if (!userId) return [];

  const { data, error } = await supabase
    .from("resources")
    .select(buildResourceSelect({}))
    .eq("user_id", userId)
    .in("id", unique);
  if (error) throw new Error(`getResourcesByIds failed: ${error.message}`);

  const rows = (data ?? []) as unknown as ResourceRow[];
  return rows.map(mapResourceRow);
}

/** One resource by id, or null when it does not exist or belongs to another user. */
export async function getResourceById(id: string): Promise<Resource | null> {
  const [supabase, session] = await Promise.all([createClient(), getVerifiedSessionClaims()]);
  const userId = session?.userId;
  if (!userId) return null;

  const { data, error } = await supabase
    .from("resources")
    .select(buildResourceSelect({}))
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    if ((error as ProfileLikeError).message?.includes("0 rows")) return null;
    throw new Error(`getResourceById failed: ${error.message}`);
  }
  if (!data) return null;
  return mapResourceRow(data as unknown as ResourceRow);
}

/** Collections with non-archived resource counts and direct child counts. */
export async function getCollectionsWithCounts(): Promise<CollectionWithCount[]> {
  const supabase = await createClient();
  const [collections, linksResult] = await Promise.all([
    getCollections(),
    supabase.from("resource_collections").select("collection_id, resources(status)"),
  ]);
  if (linksResult.error) {
    throw new Error(`getCollectionsWithCounts failed: ${linksResult.error.message}`);
  }

  const counts = new Map<string, number>();
  const childCounts = new Map<string, number>();
  for (const collection of collections) {
    if (collection.parentId) {
      childCounts.set(collection.parentId, (childCounts.get(collection.parentId) ?? 0) + 1);
    }
  }

  const links = (linksResult.data ?? []) as unknown as {
    collection_id: string;
    resources?: { status?: string } | { status?: string }[] | null;
  }[];
  for (const link of links) {
    const resource = Array.isArray(link.resources) ? link.resources[0] : link.resources;
    if (!resource || resource.status === "archived") continue;
    counts.set(link.collection_id, (counts.get(link.collection_id) ?? 0) + 1);
  }

  return collections.map((collection) => ({
    collection,
    resourceCount: counts.get(collection.id) ?? 0,
    childCount: childCounts.get(collection.id) ?? 0,
  }));
}

/** Everything the collection detail page needs, or null when not owned. */
export async function getCollectionDetail(id: string): Promise<CollectionDetailData | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("collections")
    .select("id, name, description, icon, color, parent_collection_id, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`getCollectionDetail failed: ${error.message}`);
  if (!data) return null;

  const collection = mapCollectionRow(data as unknown as CollectionRow);

  const [allWithCounts, initial, archived] = await Promise.all([
    getCollectionsWithCounts(),
    listResources({ preset: "all", collectionId: id, sort: "newest" }, 0, DEFAULT_PAGE_SIZE),
    supabase
      .from("resources")
      .select("id, resource_collections!inner(collection_id)", { count: "exact", head: true })
      .eq("resource_collections.collection_id", id)
      .eq("status", "archived"),
  ]);

  const children = allWithCounts.filter((item) => item.collection.parentId === id);

  return {
    collection,
    children,
    activeCount: initial.total,
    archivedCount: archived.count ?? 0,
    initial,
  };
}

/**
 * Head-only count query for overview stats. Uses the same filters as the
 * corresponding list preset without transferring resource rows or joins.
 */
async function countResources(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  preset: NonNullable<ResourceFilters["preset"]>,
): Promise<number> {
  let query = supabase
    .from("resources")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);

  switch (preset) {
    case "archive":
      query = query.eq("status", "archived");
      break;
    case "favorites":
      query = query.eq("is_favorite", true).neq("status", "archived");
      break;
    case "unread":
      query = query.eq("status", "unread");
      break;
    case "learning":
      query = query.eq("status", "learning");
      break;
    case "completed":
      query = query.eq("status", "completed");
      break;
    case "all":
    case "recent":
    default:
      query = query.neq("status", "archived");
      break;
  }

  const { count, error } = await query;
  if (error) throw new Error(`countResources failed: ${error.message}`);
  return count ?? 0;
}

/** Counts and preview lists for the overview page. */
export async function getOverviewData(): Promise<OverviewData> {
  const [supabase, session] = await Promise.all([createClient(), getVerifiedSessionClaims()]);
  const userId = session?.userId;
  if (!userId) {
    return {
      stats: {
        activeCount: 0,
        archivedCount: 0,
        favoritesCount: 0,
        learningCount: 0,
        unreadCount: 0,
        collectionCount: 0,
      },
      recentlySaved: [],
      continueLearning: [],
      favoritePreview: [],
    };
  }

  const [
    collectionsResult,
    activeCount,
    archivedCount,
    favoritesCount,
    learningCount,
    unreadCount,
    recent,
    learning,
    favorites,
  ] = await Promise.all([
    supabase.from("collections").select("id", { count: "exact", head: true }).eq("user_id", userId),
    countResources(supabase, userId, "all"),
    countResources(supabase, userId, "archive"),
    countResources(supabase, userId, "favorites"),
    countResources(supabase, userId, "learning"),
    countResources(supabase, userId, "unread"),
    listResources({ preset: "all", sort: "newest" }, 0, 3),
    listResources({ preset: "learning", sort: "updated" }, 0, 3),
    listResources({ preset: "favorites", sort: "newest" }, 0, 4),
  ]);

  if (collectionsResult.error) {
    throw new Error(`getOverviewData failed: ${collectionsResult.error.message}`);
  }

  return {
    stats: {
      activeCount,
      archivedCount,
      favoritesCount,
      learningCount,
      unreadCount,
      collectionCount: collectionsResult.count ?? 0,
    },
    recentlySaved: recent.resources,
    continueLearning: learning.resources,
    favoritePreview: favorites.resources,
  };
}
