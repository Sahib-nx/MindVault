/**
 * CSV helpers for the personal library export.
 *
 * Every cell is quoted when needed and prefixed with an apostrophe when it
 * starts with a character that a spreadsheet would treat as a formula
 * (= + - @ tab or carriage return). That stops formula injection while keeping
 * the original text readable.
 */

const FORMULA_PREFIXES = ["=", "+", "-", "@", "\t", "\r"];

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const guarded = FORMULA_PREFIXES.some((prefix) => raw.startsWith(prefix)) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}

export function toCsv(rows: readonly (readonly unknown[])[]): string {
  return rows.map((row) => row.map(escapeCsvCell).join(",")).join("\r\n") + "\r\n";
}

export const RESOURCE_CSV_HEADERS = [
  "Title",
  "URL",
  "Description",
  "Type",
  "Platform",
  "Status",
  "Favorite",
  "Tags",
  "Collections",
  "Saved",
  "Updated",
] as const;

export interface ResourceCsvRow {
  title: string;
  url: string;
  description: string;
  type: string;
  platform: string;
  status: string;
  favorite: boolean;
  tags: string[];
  collections: string[];
  savedAt: string;
  updatedAt: string;
}

export function buildResourceCsv(rows: readonly ResourceCsvRow[]): string {
  const data = rows.map((row) => [
    row.title,
    row.url,
    row.description,
    row.type,
    row.platform,
    row.status,
    row.favorite ? "yes" : "no",
    row.tags.join(", "),
    row.collections.join(", "),
    row.savedAt,
    row.updatedAt,
  ]);
  return toCsv([[...RESOURCE_CSV_HEADERS], ...data]);
}
