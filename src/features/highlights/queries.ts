import "server-only";

import { createClient } from "@/lib/supabase/server";
import { HIGHLIGHT_COLORS, type HighlightColor } from "@/features/highlights/schemas";

export interface Highlight {
  id: string;
  text: string;
  annotation: string;
  color: HighlightColor;
  resourceId: string;
  resourceTitle: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

interface HighlightRow {
  id: string;
  text: string | null;
  annotation: string | null;
  color: string | null;
  resource_id: string;
  created_at: string;
  updated_at: string;
  resources?: { title: string | null } | { title: string | null }[] | null;
  highlight_tags?: { tags?: { name: string | null } | { name: string | null }[] | null }[] | null;
}

const HIGHLIGHT_COLUMNS =
  "id, text, annotation, color, resource_id, created_at, updated_at, resources(title), highlight_tags(tags(name))";

function asColor(value: string | null | undefined): HighlightColor {
  return value && (HIGHLIGHT_COLORS as readonly string[]).includes(value)
    ? (value as HighlightColor)
    : "amber";
}

function resourceTitleFrom(row: HighlightRow): string {
  const resource = Array.isArray(row.resources) ? row.resources[0] : row.resources;
  return resource?.title?.trim() || "Saved resource";
}

export function mapHighlightRow(row: HighlightRow): Highlight {
  const tags = Array.from(
    new Set(
      (row.highlight_tags ?? [])
        .map((link) => (Array.isArray(link.tags) ? link.tags[0] : link.tags)?.name ?? null)
        .filter((name): name is string => Boolean(name)),
    ),
  ).sort((a, b) => a.localeCompare(b));

  return {
    id: row.id,
    text: row.text ?? "",
    annotation: row.annotation ?? "",
    color: asColor(row.color),
    resourceId: row.resource_id,
    resourceTitle: resourceTitleFrom(row),
    tags,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function cleanQuery(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

export interface HighlightListResult {
  highlights: Highlight[];
  total: number;
}

/** Owner-scoped, paginated highlight list with optional full-text search. */
export async function listHighlights(
  filters: { q?: string; resourceId?: string; tagId?: string } = {},
  offset = 0,
  limit = 20,
): Promise<HighlightListResult> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { highlights: [], total: 0 };

  const safeOffset = Math.max(0, Math.floor(offset));
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));

  const select = filters.tagId
    ? `${HIGHLIGHT_COLUMNS}, highlight_tags!inner(tag_id)`
    : HIGHLIGHT_COLUMNS;

  let query = supabase.from("highlights").select(select, { count: "exact" }).eq("user_id", userId);

  if (filters.resourceId) query = query.eq("resource_id", filters.resourceId);
  if (filters.tagId) query = query.eq("highlight_tags.tag_id", filters.tagId);

  const term = cleanQuery(filters.q);
  if (term) {
    query = query.textSearch("search_vector", term, { type: "websearch", config: "english" });
  }

  const { data, count, error } = await query
    .order("created_at", { ascending: false })
    .range(safeOffset, safeOffset + safeLimit - 1);
  if (error) throw new Error(`listHighlights failed: ${error.message}`);

  const rows = (data ?? []) as unknown as HighlightRow[];
  return { highlights: rows.map(mapHighlightRow), total: count ?? rows.length };
}

export async function getHighlightsForResource(
  resourceId: string,
  limit = 20,
): Promise<Highlight[]> {
  const result = await listHighlights({ resourceId }, 0, limit);
  return result.highlights;
}

/** All of the user's tags, reused by the highlight editor. */
export async function getHighlightTagOptions(): Promise<{ id: string; name: string }[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("tags").select("id, name").order("name");
  if (error) throw new Error(`getHighlightTagOptions failed: ${error.message}`);
  return (data ?? []) as { id: string; name: string }[];
}
