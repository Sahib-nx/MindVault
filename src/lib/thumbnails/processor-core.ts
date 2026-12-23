import { createHash } from "node:crypto";

import {
  THUMBNAIL_CONTENT_TYPE,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_MAX_OUTPUT_BYTES,
  THUMBNAIL_MIN_SOURCE_HEIGHT,
  THUMBNAIL_MIN_SOURCE_WIDTH,
  THUMBNAIL_WIDTH,
} from "@/lib/thumbnails/thumbnail-url";

export type ProcessedThumbnailResult =
  | {
      ok: true;
      bytes: Buffer;
      contentType: typeof THUMBNAIL_CONTENT_TYPE;
      hash: string;
      width: number;
      height: number;
    }
  | { ok: false; errorCode: string };

const MAX_INPUT_PIXELS = 25_000_000;
const QUALITY_LADDER = [72, 56, 42] as const;

type SharpFn = (
  input: Buffer | Uint8Array,
  options?: { limitInputPixels?: number; animated?: boolean; sequentialRead?: boolean },
) => {
  metadata(): Promise<{ width?: number; height?: number }>;
  rotate(): ReturnType<SharpFn>;
  resize(
    width: number,
    height: number,
    options?: { fit?: string; position?: string; withoutEnlargement?: boolean },
  ): ReturnType<SharpFn>;
  webp(options: {
    quality: number;
    effort?: number;
    smartSubsample?: boolean;
  }): ReturnType<SharpFn>;
  toBuffer(): Promise<Buffer>;
};

let cachedSharp: SharpFn | null | undefined;
let loggedUnavailable = false;

function reportProcessorUnavailable(): void {
  if (loggedUnavailable) return;
  loggedUnavailable = true;
  console.error(
    "[mindvault:thumbnails]",
    JSON.stringify({
      event: "processor_unavailable",
      errorCode: "processor_unavailable",
      message: "sharp could not be loaded in the server runtime; thumbnails are falling back.",
    }),
  );
}

export interface ProcessThumbnailOptions {
  /** Test seam to verify unavailable-processor handling without breaking module state. */
  loadProcessor?: () => Promise<SharpFn | null>;
}

async function loadSharp(): Promise<SharpFn | null> {
  if (cachedSharp !== undefined) return cachedSharp;
  try {
    const mod = (await import("sharp")) as unknown as { default?: SharpFn } & Partial<SharpFn>;
    const fn = typeof mod === "function" ? mod : mod.default;
    cachedSharp = typeof fn === "function" ? (fn as SharpFn) : null;
  } catch {
    cachedSharp = null;
  }
  if (!cachedSharp) reportProcessorUnavailable();
  return cachedSharp;
}

/**
 * Safely decodes, strips metadata from, resizes (320x180) and encodes an image
 * into a small WebP preview (~10-50 KB, hard cap 60 KB).
 *
 * Returns a SHA-256 hex hash of the final output bytes for content-addressed
 * deduplication under `<user_id>/thumbnails/<sha256>.webp`.
 */
export async function processThumbnailImage(
  rawBytes: Uint8Array,
  options: ProcessThumbnailOptions = {},
): Promise<ProcessedThumbnailResult> {
  const sharp = options.loadProcessor ? await options.loadProcessor() : await loadSharp();
  if (!sharp) {
    if (options.loadProcessor) reportProcessorUnavailable();
    return { ok: false, errorCode: "processor_unavailable" };
  }

  const input = Buffer.from(rawBytes);

  let width = 0;
  let height = 0;
  try {
    const meta = await sharp(input, {
      limitInputPixels: MAX_INPUT_PIXELS,
      animated: false,
      sequentialRead: true,
    }).metadata();
    width = meta.width ?? 0;
    height = meta.height ?? 0;
  } catch {
    return { ok: false, errorCode: "invalid_image" };
  }

  if (width < THUMBNAIL_MIN_SOURCE_WIDTH || height < THUMBNAIL_MIN_SOURCE_HEIGHT) {
    return { ok: false, errorCode: "image_too_small" };
  }

  for (const quality of QUALITY_LADDER) {
    try {
      // No .withMetadata() call means EXIF/IPTC/XMP metadata is stripped.
      const output = await sharp(input, {
        limitInputPixels: MAX_INPUT_PIXELS,
        animated: false,
        sequentialRead: true,
      })
        .rotate()
        .resize(THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, {
          fit: "cover",
          position: "centre",
          withoutEnlargement: false,
        })
        .webp({ quality, effort: 4, smartSubsample: true })
        .toBuffer();

      if (output.byteLength > 0 && output.byteLength <= THUMBNAIL_MAX_OUTPUT_BYTES) {
        const hash = createHash("sha256").update(output).digest("hex");
        return {
          ok: true,
          bytes: output,
          contentType: THUMBNAIL_CONTENT_TYPE,
          hash,
          width: THUMBNAIL_WIDTH,
          height: THUMBNAIL_HEIGHT,
        };
      }
    } catch {
      return { ok: false, errorCode: "invalid_image" };
    }
  }

  return { ok: false, errorCode: "thumbnail_too_large" };
}
