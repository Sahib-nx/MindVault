import { validateExtractionUrl } from "@/lib/capture/extract-core";

/**
 * Pure thumbnail URL policy shared by the server pipeline and the UI mapper.
 *
 * Only two shapes are ever rendered as an image:
 * - an existing local asset path under `/thumbnails/` (or another safe
 *   same-origin path), and
 * - a content-addressed WebP cached in the MindVault Supabase Storage bucket.
 *
 * Arbitrary remote image URLs are never stored in `resources.thumbnail_url`,
 * so a compromised or hand-edited row cannot turn the library into a tracking
 * pixel or an open image proxy.
 */

export const THUMBNAIL_BUCKET = "resource-thumbnails";
export const THUMBNAIL_PREFIX = "thumbnails";
export const THUMBNAIL_WIDTH = 320;
export const THUMBNAIL_HEIGHT = 180;
export const THUMBNAIL_CONTENT_TYPE = "image/webp";
export const THUMBNAIL_MAX_OUTPUT_BYTES = 60 * 1024;
export const THUMBNAIL_MAX_SOURCE_BYTES = 5 * 1024 * 1024;
export const THUMBNAIL_SOURCE_TIMEOUT_MS = 8_000;
export const THUMBNAIL_MAX_REDIRECTS = 3;
export const THUMBNAIL_MIN_SOURCE_WIDTH = 64;
export const THUMBNAIL_MIN_SOURCE_HEIGHT = 48;

const ALLOWED_IMAGE_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH_RE = /^[a-f0-9]{64}$/;
const DELIVERY_PATH_RE =
  /^\/api\/thumbnails\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\?[a-z0-9=&_-]{1,120})?$/i;
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export type ThumbnailImageContentType = (typeof ALLOWED_IMAGE_CONTENT_TYPES)[number];

export type ThumbnailSourceKind = "youtube" | "og_image" | "twitter_image" | "image_src" | "oembed";

/**
 * Private user-scoped Storage object path (`<user_id>/thumbnails/<sha256>.webp`).
 * Returns null if either identifier fails strict format validation.
 */
export function buildPrivateThumbnailObjectPath(userId: string, hash: string): string | null {
  if (typeof userId !== "string" || typeof hash !== "string") return null;
  const uid = userId.trim().toLowerCase();
  const digest = hash.trim().toLowerCase();
  if (!UUID_RE.test(uid) || !HASH_RE.test(digest)) return null;
  return `${uid}/${THUMBNAIL_PREFIX}/${digest}.webp`;
}

/**
 * Builds the authenticated same-origin thumbnail delivery path for a resource.
 * `v` busts browser cache when a thumbnail changes; `s` scopes browser cache
 * entries per account hash without exposing raw user UUIDs or Storage paths.
 */
export function buildThumbnailDeliveryUrl(
  resourceId: string,
  hash: string,
  userScope?: string | null,
): string | null {
  if (!UUID_RE.test(resourceId) || !HASH_RE.test(hash)) return null;
  const params = new URLSearchParams({ v: hash.slice(0, 16) });
  if (userScope && /^[a-f0-9]{8,24}$/.test(userScope)) {
    params.set("s", userScope);
  }
  return `/api/thumbnails/${resourceId.toLowerCase()}?${params.toString()}`;
}

/**
 * True only when the URL points at the authenticated same-origin delivery route
 * `/api/thumbnails/<uuid>` (with optional bounded safe query string). Public
 * Supabase Storage URLs and arbitrary remote URLs are rejected.
 */
export function isCachedThumbnailUrl(value: string): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) return false;
  if (/[\u0000-\u001f\u007f\s\\]/.test(value)) return false;
  return DELIVERY_PATH_RE.test(value);
}

/** True when the stored thumbnail URL is safe to hand to the image renderer. */
export function isSafeThumbnailUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) return false;
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return false;

  if (value.startsWith("/api/thumbnails/")) {
    return isCachedThumbnailUrl(value);
  }

  if (value.startsWith("/thumbnails/")) {
    if (value.split("/").some((segment) => segment === "..")) return false;
    return true;
  }

  return false;
}

/** Extracts a YouTube video id from watch, youtu.be, shorts, live, embed and /v/ links. */
export function parseYouTubeVideoId(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0];
    return id && YOUTUBE_ID_RE.test(id) ? id : null;
  }
  if (host !== "youtube.com" && !host.endsWith(".youtube.com")) return null;

  const segments = url.pathname.split("/").filter(Boolean);
  if (segments[0] === "watch") {
    const id = url.searchParams.get("v");
    return id && YOUTUBE_ID_RE.test(id) ? id : null;
  }
  if (["shorts", "embed", "live", "v"].includes(segments[0] ?? "")) {
    const id = segments[1];
    return id && YOUTUBE_ID_RE.test(id) ? id : null;
  }
  return null;
}

/**
 * YouTube's public thumbnail endpoint for a video id. This is the same image
 * the public oEmbed response points at; no page scrape or player embed is used.
 */
export function deriveYouTubeThumbnailUrl(raw: string): string | null {
  const id = parseYouTubeVideoId(raw);
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null;
}

export function isAllowedImageContentType(raw: string | null | undefined): boolean {
  const contentType = (raw ?? "").split(";")[0].trim().toLowerCase();
  return (ALLOWED_IMAGE_CONTENT_TYPES as readonly string[]).includes(contentType);
}

export type ImageCandidateResolution =
  { ok: true; url: string } | { ok: false; errorCode: "invalid_image_url" | "blocked_image_url" };

/**
 * Resolves an image URL found in page metadata against the final page URL and
 * applies the same URL policy as safe extraction (http(s), no credentials, no
 * non-standard ports, no internal hostnames or private IP literals). DNS is
 * validated again by the image fetcher before every request.
 */
export function resolveImageCandidateUrl(
  baseUrl: string,
  rawImageUrl: string,
): ImageCandidateResolution {
  const candidate = rawImageUrl.trim();
  if (!candidate || candidate.length > 2048) return { ok: false, errorCode: "invalid_image_url" };
  if (/^(?:data|blob|javascript|file|ftp):/i.test(candidate)) {
    return { ok: false, errorCode: "blocked_image_url" };
  }

  let resolved: URL;
  try {
    resolved = new URL(candidate, baseUrl);
  } catch {
    return { ok: false, errorCode: "invalid_image_url" };
  }
  if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
    return { ok: false, errorCode: "blocked_image_url" };
  }

  const validated = validateExtractionUrl(resolved.toString());
  if (!validated.ok) {
    return {
      ok: false,
      errorCode: validated.errorCode === "blocked_url" ? "blocked_image_url" : "invalid_image_url",
    };
  }
  return { ok: true, url: validated.url.toString() };
}

/** Classifies a non-2xx image response as retryable or permanent. */
export function isRetryableImageHttpStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/** Maps fetch/process error codes to whether a later attempt could succeed. */
export function isPermanentThumbnailError(code: string): boolean {
  return [
    "invalid_url",
    "blocked_url",
    "blocked_image_url",
    "invalid_image_url",
    "unsupported_content_type",
    "unsupported_content_encoding",
    "too_large",
    "too_many_redirects",
    "invalid_redirect",
    "platform_limited",
    "no_image",
    "image_too_small",
    "invalid_image",
    "thumbnail_too_large",
    "http_not_found",
    "processor_unavailable",
  ].includes(code);
}
