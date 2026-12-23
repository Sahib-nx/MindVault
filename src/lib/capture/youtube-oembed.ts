import "server-only";

import {
  fetchYouTubeOEmbedWithDeps,
  type YouTubeOEmbedMetadata,
  type YouTubeOEmbedResponse,
} from "@/lib/capture/youtube-oembed-core";

async function boundedFetch({
  endpointUrl,
  timeoutMs,
  maxBytes,
}: {
  endpointUrl: string;
  timeoutMs: number;
  maxBytes: number;
}): Promise<YouTubeOEmbedResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(endpointUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "MindVaultMetadataBot/1.0 (+oEmbed metadata only)",
      },
      redirect: "error",
      credentials: "omit",
      signal: controller.signal,
    });

    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || !response.body) {
      return { status: response.status, contentType, body: "" };
    }

    const declaredLength = Number(response.headers.get("content-length") ?? "");
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return { status: 413, contentType, body: "" };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { status: 413, contentType, body: "" };
      }
      chunks.push(value);
    }

    const combined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return {
      status: response.status,
      contentType,
      body: new TextDecoder("utf-8").decode(combined),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches YouTube public oEmbed metadata (title, channel name, thumbnail URL).
 * Never throws; returns null when unavailable.
 */
export async function fetchYouTubeOEmbedMetadata(
  rawUrl: string,
): Promise<YouTubeOEmbedMetadata | null> {
  try {
    return await fetchYouTubeOEmbedWithDeps(rawUrl, boundedFetch);
  } catch {
    return null;
  }
}
