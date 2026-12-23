import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { NoteSort } from "@/features/notes/schemas";

export interface Note {
  id: string;
  title: string;
  content: string;
  resourceId: string | null;
  resourceTitle: string | null;
  collectionId: string | null;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

interface NoteRow {
  id: string;
  title: string | null;
  content: string | null;
  resource_id: string | null;
  collection_id: string | null;
  is_pinned: boolean | null;
  created_at: string;
  updated_at: string;
  resources?: { title: string | null } | { title: string | null }[] | null;
}

const NOTE_COLUMNS =
  "id, title, content, resource_id, collection_id, is_pinned, created_at, updated_at, resources(title)";

function resourceTitleFrom(row: NoteRow): string | null {
  const resource = Array.isArray(row.resources) ? row.resources[0] : row.resources;
  return resource?.title ?? null;
}

export function mapNoteRow(row: NoteRow): Note {
  return {
    id: row.id,
    title: row.title?.trim() || "Untitled note",
    content: row.content ?? "",
    resourceId: row.resource_id,
    resourceTitle: resourceTitleFrom(row),
    collectionId: row.collection_id,
    pinned: Boolean(row.is_pinned),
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

export interface NoteListResult {
  notes: Note[];
  total: number;
}

/** Owner-scoped, paginated note list with optional full-text search (RLS applies). */
export async function listNotes(
  filters: {
    q?: string;
    sort?: NoteSort;
    resourceId?: string;
    collectionId?: string;
  } = {},
  offset = 0,
  limit = 20,
): Promise<NoteListResult> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { notes: [], total: 0 };

  const safeOffset = Math.max(0, Math.floor(offset));
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));

  let query = supabase.from("notes").select(NOTE_COLUMNS, { count: "exact" }).eq("user_id", userId);

  if (filters.resourceId) query = query.eq("resource_id", filters.resourceId);
  if (filters.collectionId) query = query.eq("collection_id", filters.collectionId);

  const term = cleanQuery(filters.q);
  if (term) {
    query = query.textSearch("search_vector", term, { type: "websearch", config: "english" });
  }

  query = query.order("is_pinned", { ascending: false });
  switch (filters.sort ?? "updated") {
    case "created":
      query = query.order("created_at", { ascending: false });
      break;
    case "title":
      query = query.order("title", { ascending: true, nullsFirst: false });
      break;
    case "updated":
    default:
      query = query.order("updated_at", { ascending: false });
      break;
  }

  const { data, count, error } = await query.range(safeOffset, safeOffset + safeLimit - 1);
  if (error) throw new Error(`listNotes failed: ${error.message}`);

  const rows = (data ?? []) as unknown as NoteRow[];
  return { notes: rows.map(mapNoteRow), total: count ?? rows.length };
}

export async function getNoteById(id: string): Promise<Note | null> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return null;

  const { data, error } = await supabase
    .from("notes")
    .select(NOTE_COLUMNS)
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`getNoteById failed: ${error.message}`);
  if (!data) return null;
  return mapNoteRow(data as unknown as NoteRow);
}

/** Notes attached to one resource, newest first (used on the detail page). */
export async function getNotesForResource(resourceId: string, limit = 20): Promise<Note[]> {
  const result = await listNotes({ resourceId, sort: "updated" }, 0, limit);
  return result.notes;
}
