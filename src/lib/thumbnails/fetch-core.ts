import {
  type ExtractionOutcome,
  type LookupAll,
  validateExtractionUrl,
  validateResolvedTarget,
} from "@/lib/capture/extract-core";
import {
  THUMBNAIL_MAX_REDIRECTS,
  THUMBNAIL_MAX_SOURCE_BYTES,
  THUMBNAIL_SOURCE_TIMEOUT_MS,
  type ThumbnailSourceKind,
  deriveYouTubeThumbnailUrl,
  isAllowedImageContentType,
  isRetryableImageHttpStatus,
  parseYouTubeVideoId,
  resolveImageCandidateUrl,
} from "@/lib/thumbnails/thumbnail-url";

/**
 * Pure thumbnail discovery and safe binary fetch core.
 *
 * Reuses Phase 9 SSRF protections (URL validation, DNS validation for every
 * resolved address, hop-by-hop redirect validation, strict timeout and byte
 * caps) plus magic-byte sniffing so disguised HTML/SVG/binary payloads are
 * rejected before ever touching the image decoder.
 */

export interface ThumbnailBinaryResponse {
  status: number;
  headers: Record<string, string | undefined>;
  body: Uint8Array;
}

export interface ThumbnailBinaryRequest {
  url: string;
  timeoutMs: number;
  maxBytes: number;
}

export interface ThumbnailFetchDeps {
  lookupAll?: LookupAll;
  fetchBinary?: (request: ThumbnailBinaryRequest) => Promise<ThumbnailBinaryResponse>;
  extractMetadata?: (url: string) => Promise<ExtractionOutcome>;
}

export interface ThumbnailCandidate {
  url: string;
  source: ThumbnailSourceKind;
}

export type ThumbnailFetchOutcome =
  | {
      status: "downloaded";
      source: ThumbnailSourceKind;
      url: string;
      contentType: string;
      bytes: Uint8Array;
    }
  | { status: "skipped"; errorCode: string }
  | { status: "failed"; errorCode: string; retryable: boolean };

function headerValue(
  headers: Record<string, string | undefined>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

function asciiAt(bytes: Uint8Array, start: number, len: number): string {
  if (bytes.length < start + len) return "";
  let out = "";
  for (let i = start; i < start + len; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/** Validates image magic bytes so non-image responses can never reach the decoder. */
export function detectImageMimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // GIF: GIF87a or GIF89a
  const gif = asciiAt(bytes, 0, 6);
  if (gif === "GIF87a" || gif === "GIF89a") {
    return "image/gif";
  }

  // WebP: RIFF....WEBP
  if (asciiAt(bytes, 0, 4) === "RIFF" && asciiAt(bytes, 8, 4) === "WEBP") {
    return "image/webp";
  }

  // AVIF / HEIF container: ....ftyp(avif|avis|mif1)
  if (asciiAt(bytes, 4, 4) === "ftyp") {
    const brand = asciiAt(bytes, 8, 4);
    if (brand === "avif" || brand === "avis" || brand === "mif1") {
      return "image/avif";
    }
  }

  return null;
}

function safeErrorCode(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" ? code : "";
}

/**
 * Builds Level 1 thumbnail candidates for a resource without triggering any
 * login bypass or video embed. YouTube links produce direct public thumbnail
 * URLs without scraping the watch page.
 */
export function buildDirectThumbnailCandidates(rawUrl: string): ThumbnailCandidate[] {
  const candidates: ThumbnailCandidate[] = [];
  const ytId = parseYouTubeVideoId(rawUrl);
  if (ytId) {
    const hq = deriveYouTubeThumbnailUrl(rawUrl);
    if (hq) candidates.push({ url: hq, source: "youtube" });
    candidates.push({ url: `https://i.ytimg.com/vi/${ytId}/mqdefault.jpg`, source: "youtube" });
  }
  return candidates;
}

/** Downloads one candidate image with SSRF, DNS, redirect, size, and magic-byte guards. */
export async function fetchSafeImageBytes(
  candidate: ThumbnailCandidate,
  deps: Pick<ThumbnailFetchDeps, "lookupAll" | "fetchBinary">,
): Promise<ThumbnailFetchOutcome> {
  if (!deps.fetchBinary) {
    return { status: "failed", errorCode: "network_error", retryable: true };
  }

  let currentUrl = candidate.url;
  for (let hop = 0; hop <= THUMBNAIL_MAX_REDIRECTS; hop += 1) {
    const validated = await validateResolvedTarget(currentUrl, deps.lookupAll);
    if (!validated.ok) {
      return {
        status: "failed",
        errorCode:
          validated.errorCode === "blocked_url" ? "blocked_image_url" : validated.errorCode,
        retryable: validated.errorCode === "dns_error",
      };
    }

    let response: ThumbnailBinaryResponse;
    try {
      response = await deps.fetchBinary({
        url: validated.url.toString(),
        timeoutMs: THUMBNAIL_SOURCE_TIMEOUT_MS,
        maxBytes: THUMBNAIL_MAX_SOURCE_BYTES,
      });
    } catch (error) {
      const code = safeErrorCode(error);
      if (code === "timeout" || code === "ETIMEDOUT" || code === "ABORT_ERR") {
        return { status: "failed", errorCode: "timeout", retryable: true };
      }
      if (code === "too_large") {
        return { status: "failed", errorCode: "too_large", retryable: false };
      }
      if (code === "blocked_url") {
        return { status: "failed", errorCode: "blocked_image_url", retryable: false };
      }
      return { status: "failed", errorCode: "network_error", retryable: true };
    }

    if (response.status >= 300 && response.status < 400) {
      const location = headerValue(response.headers, "location");
      if (!location) {
        return { status: "failed", errorCode: "invalid_redirect", retryable: false };
      }
      if (hop === THUMBNAIL_MAX_REDIRECTS) {
        return { status: "failed", errorCode: "too_many_redirects", retryable: false };
      }
      let nextUrl: string;
      try {
        nextUrl = new URL(location, validated.url).toString();
      } catch {
        return { status: "failed", errorCode: "invalid_redirect", retryable: false };
      }
      const nextValidated = validateExtractionUrl(nextUrl);
      if (!nextValidated.ok) {
        return {
          status: "failed",
          errorCode:
            nextValidated.errorCode === "blocked_url" ? "blocked_image_url" : "invalid_image_url",
          retryable: false,
        };
      }
      currentUrl = nextUrl;
      continue;
    }

    if (response.status === 404 || response.status === 410) {
      return { status: "failed", errorCode: "http_not_found", retryable: false };
    }

    if (response.status < 200 || response.status >= 300) {
      return {
        status: "failed",
        errorCode: "http_error",
        retryable: isRetryableImageHttpStatus(response.status),
      };
    }

    const encoding = (headerValue(response.headers, "content-encoding") ?? "").trim().toLowerCase();
    if (encoding && encoding !== "identity") {
      return { status: "failed", errorCode: "unsupported_content_encoding", retryable: false };
    }

    const declaredType = headerValue(response.headers, "content-type");
    if (declaredType && !isAllowedImageContentType(declaredType)) {
      return { status: "failed", errorCode: "unsupported_content_type", retryable: false };
    }

    if (response.body.byteLength === 0) {
      return { status: "failed", errorCode: "invalid_image", retryable: false };
    }
    if (response.body.byteLength > THUMBNAIL_MAX_SOURCE_BYTES) {
      return { status: "failed", errorCode: "too_large", retryable: false };
    }

    const detectedMime = detectImageMimeFromBytes(response.body);
    if (!detectedMime) {
      return { status: "failed", errorCode: "unsupported_content_type", retryable: false };
    }

    return {
      status: "downloaded",
      source: candidate.source,
      url: validated.url.toString(),
      contentType: detectedMime,
      bytes: response.body,
    };
  }

  return { status: "failed", errorCode: "too_many_redirects", retryable: false };
}

/**
 * Discovers and safely downloads the best available Level 1 thumbnail for a
 * resource URL. Restricted platforms (Instagram, WhatsApp) and pages with no
 * valid image return `{ status: "skipped", errorCode }` so the UI cleanly
 * displays Level 2/3 local fallbacks.
 */
export async function discoverAndFetchThumbnail(
  rawUrl: string,
  deps: ThumbnailFetchDeps,
): Promise<ThumbnailFetchOutcome> {
  // 1. Direct trustworthy sources (e.g., YouTube public video thumbnail).
  const directCandidates = buildDirectThumbnailCandidates(rawUrl);
  if (directCandidates.length > 0) {
    let lastFailure: ThumbnailFetchOutcome = { status: "skipped", errorCode: "no_image" };
    for (const candidate of directCandidates) {
      const outcome = await fetchSafeImageBytes(candidate, deps);
      if (outcome.status === "downloaded") return outcome;
      lastFailure = outcome;
      if (outcome.status === "failed" && outcome.retryable) return outcome;
    }
    return lastFailure;
  }

  // 2. Public page metadata (og:image, twitter:image, image_src).
  if (!deps.extractMetadata) {
    return { status: "skipped", errorCode: "no_image" };
  }

  const metadata = await deps.extractMetadata(rawUrl);
  if (metadata.status === "skipped") {
    return { status: "skipped", errorCode: metadata.errorCode };
  }
  if (metadata.status === "failed") {
    const retryable =
      metadata.errorCode === "timeout" ||
      metadata.errorCode === "network_error" ||
      metadata.errorCode === "dns_error";
    return retryable
      ? { status: "failed", errorCode: metadata.errorCode, retryable: true }
      : { status: "skipped", errorCode: metadata.errorCode };
  }

  if (!metadata.imageUrl) {
    return { status: "skipped", errorCode: "no_image" };
  }

  const resolved = resolveImageCandidateUrl(metadata.finalUrl, metadata.imageUrl);
  if (!resolved.ok) {
    return { status: "skipped", errorCode: resolved.errorCode };
  }

  return fetchSafeImageBytes(
    {
      url: resolved.url,
      source: metadata.imageSource ?? "og_image",
    },
    deps,
  );
}
