import { buildResourceCsv, type ResourceCsvRow } from "@/lib/export/csv";

/**
 * Flattening helpers for the personal export.
 *
 * Kept free of server-only imports so the shape can be unit tested without a
 * Supabase client. The data passed in is already owner-scoped by the caller.
 */

interface ExportResourceRow {
  id: string;
  original_url: string;
  title: string | null;
  description: string | null;
  platform: string | null;
  resource_type: string;
  status: string;
  is_favorite: boolean;
  saved_at: string;
  updated_at: string;
}

interface ExportCollectionRow {
  id: string;
  name: string;
}

interface ExportTagRow {
  id: string;
  name: string;
}

interface ExportResourceLinkRow {
  resource_id: string;
}

export interface CsvExportSource {
  resources: ExportResourceRow[];
  collections: ExportCollectionRow[];
  tags: ExportTagRow[];
  resourceCollections: (ExportResourceLinkRow & { collection_id: string })[];
  resourceTags: (ExportResourceLinkRow & { tag_id: string })[];
}

/** Flattens an export into CSV rows with tag and collection names joined in. */
export function buildCsvRows(data: CsvExportSource): ResourceCsvRow[] {
  const collectionsById = new Map(data.collections.map((row) => [row.id, row.name]));
  const tagsById = new Map(data.tags.map((row) => [row.id, row.name]));

  const collectionsByResource = new Map<string, string[]>();
  for (const link of data.resourceCollections) {
    const name = collectionsById.get(link.collection_id);
    if (!name) continue;
    collectionsByResource.set(link.resource_id, [
      ...(collectionsByResource.get(link.resource_id) ?? []),
      name,
    ]);
  }

  const tagsByResource = new Map<string, string[]>();
  for (const link of data.resourceTags) {
    const name = tagsById.get(link.tag_id);
    if (!name) continue;
    tagsByResource.set(link.resource_id, [...(tagsByResource.get(link.resource_id) ?? []), name]);
  }

  return data.resources.map((row) => ({
    title: row.title?.trim() || row.original_url,
    url: row.original_url,
    description: row.description ?? "",
    type: row.resource_type,
    platform: row.platform ?? "",
    status: row.status,
    favorite: Boolean(row.is_favorite),
    tags: (tagsByResource.get(row.id) ?? []).sort((a, b) => a.localeCompare(b)),
    collections: (collectionsByResource.get(row.id) ?? []).sort((a, b) => a.localeCompare(b)),
    savedAt: row.saved_at,
    updatedAt: row.updated_at,
  }));
}

/** CSV text for the resource export. */
export function buildPersonalExportCsv(data: CsvExportSource): string {
  return buildResourceCsv(buildCsvRows(data));
}
