import "server-only";

import type { createClient } from "@/lib/supabase/server";
export { buildCsvRows, buildPersonalExportCsv } from "@/lib/export/csv-rows";

type Supabase = Awaited<ReturnType<typeof createClient>>;

const PAGE_SIZE = 500;
const MAX_ROWS_PER_TABLE = 50_000;

export interface ExportTable<T> {
  rows: T[];
  /** True when the row cap was reached and more rows exist. */
  truncated: boolean;
}

/**
 * Reads every page of one owner-scoped table with the RLS client.
 * The caller's session decides ownership; no user id is accepted here.
 */
async function readAll<T>(
  supabase: Supabase,
  table: string,
  columns: string,
): Promise<ExportTable<T>> {
  const rows: T[] = [];
  let from = 0;

  while (rows.length < MAX_ROWS_PER_TABLE) {
    const to = Math.min(from + PAGE_SIZE, MAX_ROWS_PER_TABLE) - 1;
    const { data, error } = await supabase.from(table).select(columns).range(from, to);
    if (error) throw new Error(`Export failed for ${table}: ${error.message}`);
    const page = (data ?? []) as unknown as T[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) {
      return { rows, truncated: false };
    }
    from += PAGE_SIZE;
  }

  return { rows, truncated: true };
}

interface ResourceExportRow {
  id: string;
  original_url: string;
  title: string | null;
  description: string | null;
  platform: string | null;
  resource_type: string;
  status: string;
  is_favorite: boolean;
  saved_at: string;
  created_at: string;
  updated_at: string;
}

interface CollectionExportRow {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  parent_collection_id: string | null;
  created_at: string;
  updated_at: string;
}

interface TagExportRow {
  id: string;
  name: string;
  created_at: string;
}

interface NoteExportRow {
  id: string;
  resource_id: string | null;
  collection_id: string | null;
  title: string;
  content: string;
  is_pinned: boolean;
  created_at: string;
  updated_at: string;
}

interface HighlightExportRow {
  id: string;
  resource_id: string;
  text: string;
  annotation: string | null;
  color: string;
  created_at: string;
  updated_at: string;
}

interface ReminderExportRow {
  id: string;
  resource_id: string;
  title: string;
  description: string | null;
  scheduled_at: string;
  timezone: string;
  status: string;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface ResourceCollectionRow {
  resource_id: string;
  collection_id: string;
  created_at: string;
}

interface ResourceTagRow {
  resource_id: string;
  tag_id: string;
  created_at: string;
}

interface HighlightTagRow {
  highlight_id: string;
  tag_id: string;
  created_at: string;
}

export interface PersonalExport {
  app: "MindVault";
  exportVersion: 1;
  exportedAt: string;
  truncated: boolean;
  counts: Record<string, number>;
  resources: ResourceExportRow[];
  collections: CollectionExportRow[];
  tags: TagExportRow[];
  resourceCollections: ResourceCollectionRow[];
  resourceTags: ResourceTagRow[];
  notes: NoteExportRow[];
  highlights: HighlightExportRow[];
  highlightTags: HighlightTagRow[];
  reminders: ReminderExportRow[];
}

const EXPORT_TABLES = [
  [
    "resources",
    "id, original_url, title, description, platform, resource_type, status, is_favorite, saved_at, created_at, updated_at",
  ],
  [
    "collections",
    "id, name, description, icon, color, parent_collection_id, created_at, updated_at",
  ],
  ["tags", "id, name, created_at"],
  ["resource_collections", "resource_id, collection_id, created_at"],
  ["resource_tags", "resource_id, tag_id, created_at"],
  ["notes", "id, resource_id, collection_id, title, content, is_pinned, created_at, updated_at"],
  ["highlights", "id, resource_id, text, annotation, color, created_at, updated_at"],
  ["highlight_tags", "highlight_id, tag_id, created_at"],
  [
    "resource_reminders",
    "id, resource_id, title, description, scheduled_at, timezone, status, completed_at, created_at, updated_at",
  ],
] as const;

type TableName = (typeof EXPORT_TABLES)[number][0];

/**
 * Builds the full personal export. Only the signed-in user's rows are read
 * (RLS applies). No credential table is touched anywhere in this module.
 */
export async function loadPersonalExport(supabase: Supabase): Promise<PersonalExport> {
  const results = await Promise.all(
    EXPORT_TABLES.map(async ([table, columns]) => {
      const result = await readAll<Record<string, unknown>>(supabase, table, columns);
      return [table, result] as const;
    }),
  );

  const byTable = new Map<string, ExportTable<Record<string, unknown>>>(
    results.map(([table, result]) => [table, result]),
  );

  const rowsOf = <T>(table: TableName): T[] => (byTable.get(table)?.rows ?? []) as T[];
  const truncated = results.some(([, result]) => result.truncated);

  const counts: Record<string, number> = {};
  for (const [table] of EXPORT_TABLES) counts[table] = byTable.get(table)?.rows.length ?? 0;

  return {
    app: "MindVault",
    exportVersion: 1,
    exportedAt: new Date().toISOString(),
    truncated,
    counts,
    resources: rowsOf<ResourceExportRow>("resources"),
    collections: rowsOf<CollectionExportRow>("collections"),
    tags: rowsOf<TagExportRow>("tags"),
    resourceCollections: rowsOf<ResourceCollectionRow>("resource_collections"),
    resourceTags: rowsOf<ResourceTagRow>("resource_tags"),
    notes: rowsOf<NoteExportRow>("notes"),
    highlights: rowsOf<HighlightExportRow>("highlights"),
    highlightTags: rowsOf<HighlightTagRow>("highlight_tags"),
    reminders: rowsOf<ReminderExportRow>("resource_reminders"),
  };
}
