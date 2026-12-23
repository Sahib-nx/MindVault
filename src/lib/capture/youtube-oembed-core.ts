import { z } from "zod";

import { parseYouTubeVideoId } from "@/lib/thumbnails/thumbnail-url";

/**
 * Pure YouTube oEmbed metadata parser and fetcher core.
 *
 * Uses strictly YouTube's fixed public oEmbed endpoint with a canonical video
 * watch URL constructed from the validated 11-char video id. Never scrapes
 * HTML pages, never downloads video/audio, never sends credentials, and never
 * fabricates descriptions or transcripts.
 */

export const YOUTUBE_OEMBED_TIMEOUT_MS = 5_000;
export const YOUTUBE_OEMBED_MAX_BYTES = 16 * 1024;

const youtubeOEmbedSchema = z.object({
  title: z.string().trim().min(1).max(500),
  author_name: z.string().trim().max(200).optional(),
  provider_name: z.string().trim().max(100).optional(),
  thumbnail_url: z.string().trim().max(2048).optional(),
});

export interface YouTubeOEmbedMetadata {
  videoId: string;
  title: string;
  authorName: string | null;
  providerName: string;
  thumbnailUrl: string | null;
}

export interface YouTubeOEmbedResponse {
  status: number;
  contentType: string;
  body: string;
}

export type YouTubeOEmbedFetch = (input: {
  endpointUrl: string;
  timeoutMs: number;
  maxBytes: number;
}) => Promise<YouTubeOEmbedResponse>;

export function buildYouTubeOEmbedEndpoint(rawUrl: string): {
  videoId: string;
  endpointUrl: string;
} | null {
  const videoId = parseYouTubeVideoId(rawUrl);
  if (!videoId) return null;
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  return {
    videoId,
    endpointUrl: `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(canonicalUrl)}`,
  };
}

export function parseYouTubeOEmbedPayload(
  videoId: string,
  rawBody: string,
): YouTubeOEmbedMetadata | null {
  if (!rawBody || rawBody.length > YOUTUBE_OEMBED_MAX_BYTES) return null;
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const parsed = youtubeOEmbedSchema.safeParse(json);
  if (!parsed.success) return null;

  let safeThumbnail: string | null = null;
  if (parsed.data.thumbnail_url) {
    try {
      const thumbUrl = new URL(parsed.data.thumbnail_url);
      if (
        thumbUrl.protocol === "https:" &&
        (thumbUrl.hostname === "i.ytimg.com" || thumbUrl.hostname === "img.youtube.com")
      ) {
        safeThumbnail = thumbUrl.toString();
      }
    } catch {
      safeThumbnail = null;
    }
  }

  return {
    videoId,
    title: parsed.data.title.slice(0, 500),
    authorName: parsed.data.author_name?.trim().slice(0, 200) || null,
    providerName: parsed.data.provider_name?.trim().slice(0, 100) || "YouTube",
    thumbnailUrl: safeThumbnail,
  };
}

/**
 * Fetches public YouTube oEmbed metadata using an injected bounded fetcher.
 * Returns null on non-YouTube URLs, timeouts, invalid payloads or errors so
 * enrichment can safely fall back to stored metadata.
 */
export async function fetchYouTubeOEmbedWithDeps(
  rawUrl: string,
  fetchImpl: YouTubeOEmbedFetch,
): Promise<YouTubeOEmbedMetadata | null> {
  const target = buildYouTubeOEmbedEndpoint(rawUrl);
  if (!target) return null;

  let response: YouTubeOEmbedResponse;
  try {
    response = await fetchImpl({
      endpointUrl: target.endpointUrl,
      timeoutMs: YOUTUBE_OEMBED_TIMEOUT_MS,
      maxBytes: YOUTUBE_OEMBED_MAX_BYTES,
    });
  } catch {
    return null;
  }

  if (response.status < 200 || response.status >= 300) return null;
  const contentType = (response.contentType ?? "").split(";")[0].trim().toLowerCase();
  if (contentType && contentType !== "application/json") return null;

  return parseYouTubeOEmbedPayload(target.videoId, response.body);
}
