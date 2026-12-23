import type { Platform, ResourceType } from "@/types";
import type { PublicSharedResource, ResourceShareSummary } from "@/features/sharing/types";

/**
 * Pure Phase 8 sharing helpers safe to import from client components and tests.
 * Token generation and hashing live in `token.ts` because they use node:crypto.
 */

export const SHARE_TOKEN_BYTES = 32;
export const SHARE_TOKEN_LENGTH = 43;
export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const MAX_SHARE_EXPIRY_DAYS = 365;

export const SHARE_EXPIRY_OPTIONS = [
  { value: "never", label: "Never expires", days: null },
  { value: "1", label: "After 1 day", days: 1 },
  { value: "7", label: "After 7 days", days: 7 },
  { value: "30", label: "After 30 days", days: 30 },
] as const;

export type ShareStatus = "active" | "expired" | "revoked";

export function isValidShareToken(value: unknown): value is string {
  return typeof value === "string" && SHARE_TOKEN_RE.test(value);
}

export function buildSharePath(token: string): string {
  return `/share/${token}`;
}

export function shareExpiryDaysFromOption(value: string): number | null {
  const option = SHARE_EXPIRY_OPTIONS.find((item) => item.value === value);
  return option ? option.days : null;
}

export function isValidExpiryDays(days: number): boolean {
  return Number.isInteger(days) && days >= 1 && days <= MAX_SHARE_EXPIRY_DAYS;
}

/** Converts expiry days into an ISO timestamp, or null for links that never expire. */
export function computeShareExpiry(days: number | null, now: Date = new Date()): string | null {
  if (days === null) return null;
  if (!isValidExpiryDays(days)) {
    throw new RangeError("Share expiry must be a whole number of days between 1 and 365.");
  }
  return new Date(now.getTime() + days * 86_400_000).toISOString();
}

/** Server/client-safe status classification for a share row. */
export function getShareStatus(
  share: Pick<ResourceShareSummary, "expiresAt" | "revokedAt">,
  now: number = Date.now(),
): ShareStatus {
  if (share.revokedAt) return "revoked";
  if (share.expiresAt) {
    const expiresAt = Date.parse(share.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= now) return "expired";
  }
  return "active";
}

const RESOURCE_TYPES: readonly ResourceType[] = [
  "video",
  "reel",
  "article",
  "pdf",
  "book",
  "course",
];
const PLATFORMS: readonly Platform[] = [
  "youtube",
  "instagram",
  "website",
  "whatsapp",
  "document",
  "book",
];

function safePublicUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname || !parsed.hostname.includes(".")) return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Validates and narrows one row returned by the public share RPC. Only the
 * whitelisted public fields are read; every other property is ignored.
 */
export function parsePublicSharedResourceRow(row: unknown): PublicSharedResource | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const record = row as Record<string, unknown>;

  const url = safePublicUrl(record.url);
  if (!url) return null;

  const rawTitle = typeof record.title === "string" ? record.title.trim() : "";
  const title = (rawTitle || "Untitled resource").slice(0, 500);

  const rawDescription = typeof record.description === "string" ? record.description.trim() : "";
  const description = rawDescription ? rawDescription.slice(0, 5000) : null;

  const type: ResourceType = RESOURCE_TYPES.includes(record.resource_type as ResourceType)
    ? (record.resource_type as ResourceType)
    : "article";
  const platform: Platform | null = PLATFORMS.includes(record.platform as Platform)
    ? (record.platform as Platform)
    : null;

  return { title, url, description, type, platform };
}
