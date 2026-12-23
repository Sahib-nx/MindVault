/**
 * Pure delivery logic for GET /api/thumbnails/[resourceId].
 *
 * Security invariants enforced in strict order:
 * 1. Validate session first (401 on missing/invalid auth — never 304).
 * 2. Validate resource UUID format (400).
 * 3. Load thumbnail_hash from an owner-scoped RLS query (404 if missing or
 *    owned by another user — never 304).
 * 4. Check ETag / If-None-Match ONLY after authentication and ownership pass.
 * 5. Return private, conservative cache headers with Vary: Cookie so account
 *    switches and shared caches cannot leak thumbnails.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH_RE = /^[a-f0-9]{64}$/;

export interface ThumbnailDeliveryDeps {
  getAuthenticatedUserId(): Promise<string | null>;
  getOwnedThumbnailHash(userId: string, resourceId: string): Promise<string | null>;
  downloadObject(userId: string, hash: string): Promise<Uint8Array | null>;
}

export const PRIVATE_THUMBNAIL_CACHE_CONTROL = "private, max-age=3600, must-revalidate";

function matchesIfNoneMatch(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header
    .split(",")
    .map((part) => part.trim())
    .some((tag) => tag === etag || tag === `W/${etag}` || tag === "*");
}

function baseSecurityHeaders(etag?: string): Record<string, string> {
  return {
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": PRIVATE_THUMBNAIL_CACHE_CONTROL,
    Vary: "Cookie",
    ...(etag ? { ETag: etag } : {}),
  };
}

export async function handlePrivateThumbnailRequest(
  rawResourceId: string,
  ifNoneMatch: string | null,
  deps: ThumbnailDeliveryDeps,
): Promise<Response> {
  const userId = await deps.getAuthenticatedUserId();
  if (!userId) {
    return new Response(null, {
      status: 401,
      headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  }

  const resourceId = rawResourceId.trim();
  if (!UUID_RE.test(resourceId)) {
    return new Response(null, {
      status: 400,
      headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  }

  const hash = await deps.getOwnedThumbnailHash(userId, resourceId);
  if (!hash || !HASH_RE.test(hash)) {
    return new Response(null, {
      status: 404,
      headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  }

  const etag = `"${hash}"`;
  // Conditional 304 is only permitted after auth + ownership succeed.
  if (matchesIfNoneMatch(ifNoneMatch, etag)) {
    return new Response(null, {
      status: 304,
      headers: baseSecurityHeaders(etag),
    });
  }

  const bytes = await deps.downloadObject(userId, hash);
  if (!bytes || bytes.byteLength === 0) {
    return new Response(null, {
      status: 404,
      headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  }

  return new Response(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(bytes.byteLength),
      ...baseSecurityHeaders(etag),
    },
  });
}
