/**
 * Small client-safe helpers for authentication navigation.
 */

/**
 * Accept only same-site relative paths. Rejects absolute URLs, protocol
 * relative URLs (//evil.com) and backslash tricks.
 */
export function safeNextPath(value: string | null | undefined): string {
  if (!value) return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  return value;
}

/** Builds a referral path with the `next` query parameter when it is not "/". */
export function withNextParam(path: string, next: string): string {
  const safeNext = safeNextPath(next);
  if (safeNext === "/") return path;
  return `${path}?next=${encodeURIComponent(safeNext)}`;
}
