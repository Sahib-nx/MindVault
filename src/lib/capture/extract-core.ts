import { detectPlatform, parseResourceUrl } from "@/lib/url";

/**
 * Safe extraction policy and HTML parsing helpers.
 *
 * This module is pure and dependency-free so every security decision can be
 * unit tested without network access. The server-only extractor in
 * `src/lib/capture/extractor.ts` performs the actual HTTP request using the
 * validators exported here.
 */

export type ExtractionOutcome =
  | {
      status: "ready";
      title: string | null;
      description: string | null;
      siteName: string | null;
      text: string | null;
      finalUrl: string;
      imageUrl?: string | null;
      imageSource?: "og_image" | "twitter_image" | "image_src" | null;
    }
  | { status: "skipped"; errorCode: string }
  | { status: "failed"; errorCode: string };

export type LookupAddress = { address: string; family: 4 | 6 };

export type LookupAll = (hostname: string) => Promise<LookupAddress[]>;

export interface ExtractionFetchResponse {
  status: number;
  headers: Record<string, string | undefined>;
  body: string;
}

export interface ExtractionFetchRequest {
  url: string;
  timeoutMs: number;
  maxBytes: number;
}

export interface ExtractionDeps {
  lookupAll?: LookupAll;
  fetchText?: (request: ExtractionFetchRequest) => Promise<ExtractionFetchResponse>;
}

export const EXTRACTION_TIMEOUT_MS = 8_000;
export const EXTRACTION_MAX_BYTES = 1_500_000;
export const EXTRACTION_MAX_REDIRECTS = 4;
export const EXTRACTION_MAX_TEXT_CHARS = 12_000;
export const EXTRACTION_MAX_TITLE_CHARS = 500;
export const EXTRACTION_MAX_DESCRIPTION_CHARS = 5_000;
export const EXTRACTION_MAX_SITE_NAME_CHARS = 200;

const ALLOWED_CONTENT_TYPES = ["text/html", "application/xhtml+xml", "text/plain"];

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "instance-data",
]);

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".lan"];

/** Hostnames that must never be fetched, before any DNS lookup. */
export function isBlockedHostname(rawHostname: string): boolean {
  const hostname = rawHostname.trim().toLowerCase().replace(/\.$/, "");
  if (!hostname) return true;
  if (BLOCKED_HOSTNAMES.has(hostname)) return true;
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return true;
  return false;
}

function parseIpv4(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value < 0 || value > 255) return null;
    if (part.length > 1 && part.startsWith("0")) return null;
    octets.push(value);
  }
  return octets;
}

function isBlockedIpv4(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // "this network"
  if (a === 10) return true; // private
  if (a === 127) return true; // loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a === 169 && b === 254) return true; // link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // documentation
  if (a === 192 && b === 168) return true; // private
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // documentation
  if (a === 203 && b === 0 && c === 113) return true; // documentation
  if (a >= 224) return true; // multicast, reserved, broadcast
  return false;
}

function expandIpv6(raw: string): number[] | null {
  let ip = raw.trim().toLowerCase();
  // Strip zone id (fe80::1%eth0) and brackets.
  ip = ip.replace(/^\[|\]$/g, "");
  const zoneIndex = ip.indexOf("%");
  if (zoneIndex >= 0) ip = ip.slice(0, zoneIndex);
  if (!ip.includes(":")) return null;

  // Embedded IPv4 tail (e.g. ::ffff:127.0.0.1).
  let ipv4Tail: number[] | null = null;
  const lastColon = ip.lastIndexOf(":");
  const tail = ip.slice(lastColon + 1);
  if (tail.includes(".")) {
    ipv4Tail = parseIpv4(tail);
    if (!ipv4Tail) return null;
    ip = `${ip.slice(0, lastColon + 1)}${((ipv4Tail[0] << 8) | ipv4Tail[1]).toString(
      16,
    )}:${((ipv4Tail[2] << 8) | ipv4Tail[3]).toString(16)}`;
  }

  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (left.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return null;
  if (right.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return null;

  let groups: string[];
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...Array.from({ length: missing }, () => "0"), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }
  if (groups.length !== 8) return null;
  return groups.map((part) => parseInt(part, 16));
}

function isBlockedIpv6(groups: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
  const allZeroPrefix = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  // :: and ::1
  if (allZeroPrefix && g5 === 0 && g6 === 0 && g7 <= 1) return true;
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d)
  if (allZeroPrefix && (g5 === 0xffff || g5 === 0)) {
    const octets = [(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff];
    return isBlockedIpv4(octets);
  }
  // NAT64 64:ff9b::/96
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    const octets = [(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff];
    return isBlockedIpv4(octets);
  }
  if ((g0 & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((g0 & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((g0 & 0xffc0) === 0xfec0) return true; // site-local (deprecated)
  if ((g0 & 0xff00) === 0xff00) return true; // multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // documentation
  if (g0 === 0x2001 && g1 === 0x0000) return true; // Teredo/benchmarking-ish
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // discard-only
  return false;
}

/** True when an IP literal is publicly routable and safe to fetch. */
export function isPublicIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim();
  if (!ip) return false;
  if (ip.includes(":")) {
    const groups = expandIpv6(ip);
    if (!groups) return false;
    return !isBlockedIpv6(groups);
  }
  const octets = parseIpv4(ip);
  if (!octets) return false;
  return !isBlockedIpv4(octets);
}

export function isIpLiteral(value: string): boolean {
  const trimmed = value.trim().replace(/^\[|\]$/g, "");
  return parseIpv4(trimmed) !== null || expandIpv6(trimmed) !== null;
}

/**
 * Validates a URL for server-side extraction. Rejects non-http(s) schemes,
 * embedded credentials, non-standard ports and obviously internal hostnames.
 * DNS resolution is validated separately before every request and redirect.
 */
export function validateExtractionUrl(
  raw: string,
): { ok: true; url: URL } | { ok: false; errorCode: string } {
  const parsed = parseResourceUrl(raw);
  if (!parsed.ok) return { ok: false, errorCode: "invalid_url" };

  let url: URL;
  try {
    url = new URL(parsed.original);
  } catch {
    return { ok: false, errorCode: "invalid_url" };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, errorCode: "invalid_url" };
  }
  if (url.username || url.password) {
    return { ok: false, errorCode: "blocked_url" };
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    return { ok: false, errorCode: "blocked_url" };
  }
  if (isBlockedHostname(url.hostname)) {
    return { ok: false, errorCode: "blocked_url" };
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIpLiteral(host) && !isPublicIpAddress(host)) {
    return { ok: false, errorCode: "blocked_url" };
  }
  return { ok: true, url };
}

/**
 * Validates the target URL and every resolved address. All returned addresses
 * must be public, which protects against a hostname resolving to both a public
 * and an internal address.
 */
export async function validateResolvedTarget(
  raw: string,
  lookupAll?: LookupAll,
): Promise<{ ok: true; url: URL; addresses: LookupAddress[] } | { ok: false; errorCode: string }> {
  const validated = validateExtractionUrl(raw);
  if (!validated.ok) return validated;

  const host = validated.url.hostname.replace(/^\[|\]$/g, "");
  if (isIpLiteral(host)) {
    if (!isPublicIpAddress(host)) return { ok: false, errorCode: "blocked_url" };
    return {
      ok: true,
      url: validated.url,
      addresses: [{ address: host, family: host.includes(":") ? 6 : 4 }],
    };
  }

  if (!lookupAll) return { ok: false, errorCode: "dns_error" };
  let addresses: LookupAddress[];
  try {
    addresses = await lookupAll(validated.url.hostname);
  } catch {
    return { ok: false, errorCode: "dns_error" };
  }
  if (!addresses || addresses.length === 0) {
    return { ok: false, errorCode: "dns_error" };
  }
  if (addresses.some((entry) => !isPublicIpAddress(entry.address))) {
    return { ok: false, errorCode: "blocked_url" };
  }
  return { ok: true, url: validated.url, addresses };
}

/**
 * Platform extraction policy. MindVault never scrapes private content, never
 * bypasses login/paywall restrictions and never downloads video or PDF bodies.
 * These links are still saved and organized by AI from the URL metadata.
 */
export function extractionPolicyForUrl(
  raw: string,
): { allowed: true } | { allowed: false; errorCode: string } {
  const platform = detectPlatform(raw);
  if (platform === "youtube" || platform === "instagram" || platform === "whatsapp") {
    return { allowed: false, errorCode: "platform_limited" };
  }
  try {
    const url = new URL(raw);
    const path = url.pathname.toLowerCase();
    if (path.endsWith(".pdf")) return { allowed: false, errorCode: "unsupported_content_type" };
    if (
      /\.(?:mp4|webm|mov|avi|mkv|mp3|wav|zip|rar|7z|tar|gz|exe|dmg|iso|docx?|xlsx?|pptx?)$/i.test(
        path,
      )
    ) {
      return { allowed: false, errorCode: "unsupported_content_type" };
    }
  } catch {
    return { allowed: false, errorCode: "invalid_url" };
  }
  return { allowed: true };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  copy: "©",
  reg: "®",
  trade: "™",
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (entity.startsWith("#")) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function clamp(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  const cleaned = collapseWhitespace(value);
  if (!cleaned) return null;
  return cleaned.slice(0, max).trim() || null;
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrPattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrPattern.exec(tag)) !== null) {
    const name = match[1].toLowerCase();
    const rawValue = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[name] = decodeHtmlEntities(rawValue);
  }
  return attrs;
}

function findMetaContent(html: string, keys: string[]): string | null {
  const metaPattern = /<meta\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaPattern.exec(html)) !== null) {
    const attrs = parseAttributes(match[0]);
    const key = (attrs.property ?? attrs.name ?? "").toLowerCase();
    if (keys.includes(key) && attrs.content) {
      const value = collapseWhitespace(attrs.content);
      if (value) return value;
    }
  }
  return null;
}

function stripHtmlToText(html: string): string {
  return collapseWhitespace(
    decodeHtmlEntities(
      html
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(
          /<(script|style|noscript|template|svg|canvas|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
          " ",
        )
        .replace(/<(nav|header|footer|aside|form|button)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, " ")
        .replace(/<[^>]+>/g, " "),
    ),
  );
}

export interface ParsedPageMetadata {
  title: string | null;
  description: string | null;
  siteName: string | null;
  text: string | null;
  imageUrl?: string | null;
  imageSource?: "og_image" | "twitter_image" | "image_src" | null;
}

function findLinkHref(html: string, relValue: string): string | null {
  const linkPattern = /<link\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkPattern.exec(html)) !== null) {
    const attrs = parseAttributes(match[0]);
    const rel = (attrs.rel ?? "").toLowerCase().split(/\s+/);
    if (rel.includes(relValue) && attrs.href) {
      const value = collapseWhitespace(attrs.href);
      if (value) return value;
    }
  }
  return null;
}

function findImageMetadata(html: string): {
  imageUrl: string | null;
  imageSource: "og_image" | "twitter_image" | "image_src" | null;
} {
  const og = findMetaContent(html, ["og:image:secure_url", "og:image"]);
  if (og) return { imageUrl: clamp(og, 2048), imageSource: "og_image" };

  const twitter = findMetaContent(html, ["twitter:image", "twitter:image:src"]);
  if (twitter) return { imageUrl: clamp(twitter, 2048), imageSource: "twitter_image" };

  const linkSrc = findLinkHref(html, "image_src");
  if (linkSrc) return { imageUrl: clamp(linkSrc, 2048), imageSource: "image_src" };

  return { imageUrl: null, imageSource: null };
}

/** Extracts readable metadata and text from HTML without executing scripts. */
export function extractReadableContent(html: string, contentType: string): ParsedPageMetadata {
  if (contentType.startsWith("text/plain")) {
    const text = collapseWhitespace(html).slice(0, EXTRACTION_MAX_TEXT_CHARS).trim();
    return { title: null, description: null, siteName: null, text: text || null };
  }

  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, " ");
  const titleTag = withoutComments.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] ?? null;
  const ogTitle = findMetaContent(withoutComments, ["og:title", "twitter:title"]);
  const title = clamp(
    ogTitle ?? (titleTag ? decodeHtmlEntities(titleTag) : null),
    EXTRACTION_MAX_TITLE_CHARS,
  );

  const description = clamp(
    findMetaContent(withoutComments, ["description", "og:description", "twitter:description"]),
    EXTRACTION_MAX_DESCRIPTION_CHARS,
  );
  const siteName = clamp(
    findMetaContent(withoutComments, ["og:site_name", "application-name"]),
    EXTRACTION_MAX_SITE_NAME_CHARS,
  );
  const imageMeta = findImageMetadata(withoutComments);

  const bodyMatch =
    withoutComments.match(/<article\b[^>]*>([\s\S]*?)<\/article\s*>/i) ??
    withoutComments.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i) ??
    withoutComments.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i);
  const rawText = bodyMatch ? bodyMatch[1] : withoutComments;
  const text = stripHtmlToText(rawText).slice(0, EXTRACTION_MAX_TEXT_CHARS).trim() || null;

  return {
    title,
    description,
    siteName,
    text,
    ...(imageMeta.imageUrl
      ? { imageUrl: imageMeta.imageUrl, imageSource: imageMeta.imageSource }
      : {}),
  };
}

function normalizeContentType(raw: string | undefined): string {
  return (raw ?? "").split(";")[0].trim().toLowerCase();
}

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

function safeErrorMessage(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" ? code : "";
}

/**
 * Runs one bounded extraction with redirect, DNS, content-type and size checks.
 * Never throws; failures are returned as safe codes for the resource row.
 */
export async function extractUrlContent(
  rawUrl: string,
  deps: ExtractionDeps = {},
): Promise<ExtractionOutcome> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= EXTRACTION_MAX_REDIRECTS; hop += 1) {
    const validated = await validateResolvedTarget(currentUrl, deps.lookupAll);
    if (!validated.ok) return { status: "failed", errorCode: validated.errorCode };

    const policy = extractionPolicyForUrl(validated.url.toString());
    if (!policy.allowed) {
      return { status: "skipped", errorCode: policy.errorCode };
    }

    if (!deps.fetchText) return { status: "failed", errorCode: "network_error" };

    let response: ExtractionFetchResponse;
    try {
      response = await deps.fetchText({
        url: validated.url.toString(),
        timeoutMs: EXTRACTION_TIMEOUT_MS,
        maxBytes: EXTRACTION_MAX_BYTES,
      });
    } catch (error) {
      const code = safeErrorMessage(error);
      if (code === "timeout" || code === "ETIMEDOUT" || code === "ABORT_ERR") {
        return { status: "failed", errorCode: "timeout" };
      }
      if (code === "too_large") return { status: "failed", errorCode: "too_large" };
      if (code === "blocked_url") return { status: "failed", errorCode: "blocked_url" };
      return { status: "failed", errorCode: "network_error" };
    }

    if (response.status >= 300 && response.status < 400) {
      const location = headerValue(response.headers, "location");
      if (!location) return { status: "failed", errorCode: "http_error" };
      if (hop === EXTRACTION_MAX_REDIRECTS)
        return { status: "failed", errorCode: "too_many_redirects" };
      let nextUrl: string;
      try {
        nextUrl = new URL(location, validated.url).toString();
      } catch {
        return { status: "failed", errorCode: "invalid_redirect" };
      }
      const nextValidated = validateExtractionUrl(nextUrl);
      if (!nextValidated.ok) return { status: "failed", errorCode: nextValidated.errorCode };
      currentUrl = nextUrl;
      continue;
    }

    if (response.status < 200 || response.status >= 300) {
      return { status: "failed", errorCode: "http_error" };
    }

    const contentType = normalizeContentType(headerValue(response.headers, "content-type"));
    if (contentType && !ALLOWED_CONTENT_TYPES.includes(contentType)) {
      return { status: "skipped", errorCode: "unsupported_content_type" };
    }
    if (!contentType) {
      // Sniff minimal HTML/plain text without trusting binary bodies.
      const prefix = response.body.slice(0, 200).trimStart().toLowerCase();
      if (!prefix.startsWith("<!doctype html") && !prefix.startsWith("<html")) {
        return { status: "skipped", errorCode: "unsupported_content_type" };
      }
    }

    const parsed = extractReadableContent(response.body, contentType || "text/html");
    return {
      status: "ready",
      title: parsed.title,
      description: parsed.description,
      siteName: parsed.siteName,
      text: parsed.text,
      finalUrl: validated.url.toString(),
      ...(parsed.imageUrl ? { imageUrl: parsed.imageUrl, imageSource: parsed.imageSource } : {}),
    };
  }

  return { status: "failed", errorCode: "too_many_redirects" };
}

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/i;

/**
 * Finds the first http(s) URL inside pasted or shared text. Trailing
 * punctuation from chat messages is trimmed; the result is validated with the
 * same URL rules as manual saving.
 */
export function extractFirstUrl(text: string | null | undefined): string | null {
  if (typeof text !== "string") return null;
  const match = text.match(URL_PATTERN);
  if (!match) return null;
  let candidate = match[0];
  // Trim common trailing punctuation without eating balanced parentheses in paths.
  while (/[.,;:!?)\]}>'"”’]$/.test(candidate)) {
    const last = candidate[candidate.length - 1];
    if (
      last === ")" &&
      (candidate.match(/\(/g)?.length ?? 0) >= (candidate.match(/\)/g)?.length ?? 0)
    ) {
      break;
    }
    candidate = candidate.slice(0, -1);
  }
  const parsed = parseResourceUrl(candidate);
  return parsed.ok ? parsed.original : null;
}

/** Removes the shared URL from a text snippet to use as a note. */
export function sharedTextWithoutUrl(text: string | null | undefined, url: string | null): string {
  if (typeof text !== "string") return "";
  let result = text;
  if (url) result = result.split(url).join(" ");
  result = result.replace(URL_PATTERN, " ");
  return collapseWhitespace(result).slice(0, 5000);
}
