/**
 * Tag name helpers shared by the browser forms and the server actions.
 *
 * The database blocks duplicate tag names per user with a unique index on
 * lower(btrim(name)). These helpers apply the same rule before a tag is sent:
 * trim spaces, collapse inner runs of spaces, drop a leading "#", compare
 * case-insensitively. Tag names are stored in lowercase so the same text is
 * shown everywhere.
 */

export const MAX_TAG_LENGTH = 50;
export const MAX_TAGS_PER_RESOURCE = 8;

export function normalizeTagName(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .slice(0, MAX_TAG_LENGTH)
    .trim();
}

/** Splits a comma-separated input into unique, normalized tag names. */
export function parseTagInput(raw: string, limit = MAX_TAGS_PER_RESOURCE): string[] {
  return sanitizeTagNames(raw.split(","), limit);
}

/** Normalizes an array of tag names and removes case-insensitive duplicates. */
export function sanitizeTagNames(
  values: readonly string[],
  limit = MAX_TAGS_PER_RESOURCE,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    const name = normalizeTagName(value);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    result.push(name);
    if (result.length >= limit) break;
  }
  return result;
}
