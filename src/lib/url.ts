import type { Platform, ResourceType } from "@/types";

/**
 * URL helpers for saved resources.
 *
 * Rules:
 * - Only http:// and https:// links are accepted.
 * - The original string is preserved exactly as the user typed it (trimmed).
 * - The normalized form is used only to compare links for duplicates.
 * - Query strings and fragments are preserved so the destination does not change.
 */

export type ParsedResourceUrl =
  { ok: true; original: string; normalized: string } | { ok: false; error: string };

export const MAX_URL_LENGTH = 2048;

export function parseResourceUrl(raw: string): ParsedResourceUrl {
  const original = raw.trim();
  if (!original) {
    return { ok: false, error: "Enter the link you want to save." };
  }
  if (original.length > MAX_URL_LENGTH) {
    return { ok: false, error: "This link is too long to save." };
  }

  let url: URL;
  try {
    url = new URL(original);
  } catch {
    return { ok: false, error: "Enter a full URL that starts with http:// or https://." };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// links can be saved." };
  }
  const isIpv6Literal = url.hostname.startsWith("[") && url.hostname.endsWith("]");
  if (!url.hostname || (!url.hostname.includes(".") && !isIpv6Literal)) {
    return { ok: false, error: "Enter a full URL that starts with http:// or https://." };
  }

  // URL already lowercases the host and drops default ports. Keep the path
  // exactly as given, except an empty root path.
  const pathname = url.pathname === "/" ? "" : url.pathname;
  const normalized = `${url.protocol}//${url.host}${pathname}${url.search}${url.hash}`;

  return { ok: true, original, normalized };
}

/** Turns a URL into a readable title when the user did not type one. */
export function fallbackTitleFromUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const segments = url.pathname.split("/").filter(Boolean);

    // Instagram URLs contain opaque shortcodes (e.g. /reel/DHP4LPSQ0/) that
    // make poor titles; use clean honest platform-aware fallbacks instead.
    if (host === "instagram.com" || host.endsWith(".instagram.com")) {
      const first = (segments[0] ?? "").toLowerCase();
      if (first === "reel" || first === "reels") return "Instagram Reel";
      if (first === "p") return "Instagram Post";
      if (first === "tv") return "Instagram Video";
      return "Instagram Link";
    }

    const last = segments.length > 0 ? segments[segments.length - 1] : "";

    let candidate = "";
    try {
      candidate = decodeURIComponent(last);
    } catch {
      candidate = last;
    }
    candidate = candidate
      .replace(/\.[a-z0-9]{1,6}$/i, "")
      .replace(/[-_+]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    const title = candidate.length >= 2 ? `${candidate} · ${host}` : host;
    return title.slice(0, 500);
  } catch {
    return raw.slice(0, 500);
  }
}

/** Infers the platform from the URL host and path. */
export function detectPlatform(raw: string): Platform {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtube.com" || host === "youtu.be" || host.endsWith(".youtube.com")) {
      return "youtube";
    }
    if (host === "instagram.com" || host.endsWith(".instagram.com")) {
      return "instagram";
    }
    if (host === "wa.me" || host.endsWith("whatsapp.com")) {
      return "whatsapp";
    }
    if (url.pathname.toLowerCase().endsWith(".pdf")) {
      return "document";
    }
    return "website";
  } catch {
    return "website";
  }
}

/** Infers a default resource type from the URL. */
export function inferResourceType(raw: string): ResourceType {
  const platform = detectPlatform(raw);
  try {
    const url = new URL(raw);
    const path = url.pathname.toLowerCase();
    if (platform === "youtube" && (path.startsWith("/shorts/") || path.startsWith("/live/"))) {
      return "reel";
    }
    if (platform === "youtube") return "video";
    if (platform === "instagram") {
      return path.startsWith("/reel/") || path.startsWith("/reels/") ? "reel" : "article";
    }
    if (path.endsWith(".pdf")) return "pdf";
    return "article";
  } catch {
    return "article";
  }
}
