"use client";

import * as React from "react";

import { ThumbnailFallback } from "@/components/shared/resource-badges";
import { THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH } from "@/lib/thumbnails/thumbnail-url";
import { cn } from "@/lib/utils";
import type { Platform, ResourceType } from "@/types";

interface ResourceThumbnailProps {
  /** Safe local asset path or cached WebP URL, or null for fallback artwork. */
  src: string | null;
  type: ResourceType;
  platform?: Platform | null;
  title?: string | null;
  tags?: readonly string[] | null;
  seed?: string | null;
  /** True only for above-the-fold visible thumbnails that should load eagerly. */
  priority?: boolean;
  /** Explicit loading override; defaults to eager when priority is true, else lazy. */
  loading?: "eager" | "lazy";
  compact?: boolean;
  className?: string;
  imageClassName?: string;
}

/**
 * Renders a controlled resource thumbnail with zero layout shift and automatic
 * Level 2 (topic) / Level 3 (resource-type) fallback.
 *
 * If an image fails to load once, it switches to the local fallback immediately
 * and never retries the failing URL in a loop.
 */
export function ResourceThumbnail({
  src,
  type,
  platform,
  title,
  tags,
  seed,
  priority = false,
  loading,
  compact = false,
  className,
  imageClassName,
}: ResourceThumbnailProps) {
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = React.useState<string | null>(null);

  const showImage = Boolean(src) && failedSrc !== src;
  const effectiveLoading = loading ?? (priority ? "eager" : "lazy");

  return (
    <div className={cn("relative size-full overflow-hidden", className)}>
      <ThumbnailFallback
        type={type}
        platform={platform}
        title={title}
        tags={tags}
        seed={seed}
        compact={compact}
      />
      {showImage && src && (
        // Controlled local assets and cached 320x180 WebP previews only.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          width={THUMBNAIL_WIDTH}
          height={THUMBNAIL_HEIGHT}
          loading={effectiveLoading}
          decoding="async"
          fetchPriority={priority ? "high" : undefined}
          onLoad={() => setLoadedSrc(src)}
          onError={() => setFailedSrc(src)}
          className={cn(
            "absolute inset-0 size-full object-cover transition-opacity duration-200",
            loadedSrc === src ? "opacity-100" : "opacity-0",
            imageClassName,
          )}
        />
      )}
    </div>
  );
}
