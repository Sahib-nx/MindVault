import {
  FileQuestion,
  BookOpen,
  Briefcase,
  Code2,
  Cpu,
  GraduationCap,
  HeartPulse,
  Landmark,
  Palette,
  PlayCircle,
  Sigma,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { platformMeta, resourceStatusMeta, resourceTypeMeta } from "@/lib/resource-meta";
import { deriveThumbnailFallback, type FallbackTopic } from "@/lib/thumbnails/fallback";
import { cn } from "@/lib/utils";
import type { Platform, ResourceStatus, ResourceType } from "@/types";

export function PlatformBadge({
  platform,
  className,
  compact = false,
}: {
  platform: Platform;
  className?: string;
  compact?: boolean;
}) {
  const meta = platformMeta[platform];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex w-fit shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium ring-1 backdrop-blur-sm ring-inset",
        meta.className,
        className,
      )}
    >
      <Icon className="size-3" aria-hidden />
      {!compact && meta.label}
    </span>
  );
}

export function TypeBadge({ type, className }: { type: ResourceType; className?: string }) {
  const meta = resourceTypeMeta[type];
  const Icon = meta.icon;
  return (
    <Badge variant="outline" className={cn("bg-card/80 backdrop-blur-sm", className)}>
      <Icon aria-hidden />
      {meta.label}
    </Badge>
  );
}

export function StatusBadge({ status, className }: { status: ResourceStatus; className?: string }) {
  const meta = resourceStatusMeta[status];
  return (
    <Badge variant={meta.badgeVariant} className={className}>
      {meta.label}
    </Badge>
  );
}

const TOPIC_ICONS: Record<FallbackTopic, React.ComponentType<{ className?: string }>> = {
  code: Code2,
  ai: Cpu,
  science: Sigma,
  islamic: Landmark,
  design: Palette,
  business: Briefcase,
  learning: GraduationCap,
  wellness: HeartPulse,
  reading: BookOpen,
  video: PlayCircle,
};

const TOPIC_SURFACE_CLASSES: Record<FallbackTopic, [string, string]> = {
  code: [
    "from-sky-500/15 via-indigo-500/10 to-muted text-sky-700 dark:text-sky-300",
    "from-indigo-500/15 via-cyan-500/10 to-muted text-indigo-700 dark:text-indigo-300",
  ],
  ai: [
    "from-violet-500/16 via-fuchsia-500/10 to-muted text-violet-700 dark:text-violet-300",
    "from-indigo-500/16 via-violet-500/10 to-muted text-indigo-700 dark:text-indigo-300",
  ],
  science: [
    "from-cyan-500/16 via-sky-500/10 to-muted text-cyan-700 dark:text-cyan-300",
    "from-blue-500/15 via-teal-500/10 to-muted text-blue-700 dark:text-blue-300",
  ],
  islamic: [
    "from-emerald-500/16 via-teal-500/10 to-muted text-emerald-700 dark:text-emerald-300",
    "from-teal-500/16 via-amber-500/10 to-muted text-teal-700 dark:text-teal-300",
  ],
  design: [
    "from-rose-500/15 via-pink-500/10 to-muted text-rose-700 dark:text-rose-300",
    "from-fuchsia-500/14 via-amber-500/10 to-muted text-fuchsia-700 dark:text-fuchsia-300",
  ],
  business: [
    "from-amber-500/16 via-orange-500/10 to-muted text-amber-800 dark:text-amber-300",
    "from-emerald-500/14 via-sky-500/10 to-muted text-emerald-700 dark:text-emerald-300",
  ],
  learning: [
    "from-indigo-500/16 via-sky-500/10 to-muted text-indigo-700 dark:text-indigo-300",
    "from-emerald-500/15 via-indigo-500/10 to-muted text-emerald-700 dark:text-emerald-300",
  ],
  wellness: [
    "from-emerald-500/15 via-lime-500/10 to-muted text-emerald-700 dark:text-emerald-300",
    "from-teal-500/15 via-cyan-500/10 to-muted text-teal-700 dark:text-teal-300",
  ],
  reading: [
    "from-amber-500/14 via-stone-500/10 to-muted text-amber-800 dark:text-amber-300",
    "from-orange-500/14 via-rose-500/8 to-muted text-orange-800 dark:text-orange-300",
  ],
  video: [
    "from-rose-500/15 via-red-500/10 to-muted text-rose-700 dark:text-rose-300",
    "from-violet-500/15 via-rose-500/10 to-muted text-violet-700 dark:text-violet-300",
  ],
};

/**
 * Deterministic, network-free thumbnail fallback:
 * - Level 2: topic-based geometric artwork & icon derived from title/tags.
 * - Level 3: resource-type placeholder when metadata is sparse.
 */
export function ThumbnailFallback({
  type,
  platform,
  title,
  tags,
  seed,
  compact = false,
  className,
}: {
  type: ResourceType;
  platform?: Platform | null;
  title?: string | null;
  tags?: readonly string[] | null;
  seed?: string | null;
  compact?: boolean;
  className?: string;
}) {
  const info = deriveThumbnailFallback({ type, platform, title, tags, seed });
  const TypeIcon = resourceTypeMeta[type].icon;
  const Icon = info.topic ? TOPIC_ICONS[info.topic] : TypeIcon;
  const surfaceClass = info.topic
    ? TOPIC_SURFACE_CLASSES[info.topic][info.variant % 2]
    : "from-accent via-muted to-secondary text-muted-foreground";

  return (
    <div
      aria-hidden
      data-thumbnail-fallback={info.source}
      data-thumbnail-topic={info.topic ?? type}
      className={cn(
        "relative flex size-full items-center justify-center overflow-hidden bg-gradient-to-br",
        surfaceClass,
        className,
      )}
    >
      {/* Subtle deterministic geometric motif — lightweight, pure CSS/SVG. */}
      <svg
        viewBox="0 0 320 180"
        preserveAspectRatio="xMidYMid slice"
        className="pointer-events-none absolute inset-0 size-full opacity-35"
        aria-hidden
      >
        {info.variant === 0 && (
          <>
            <circle cx="268" cy="36" r="64" fill="currentColor" fillOpacity="0.14" />
            <circle cx="44" cy="154" r="46" fill="currentColor" fillOpacity="0.1" />
          </>
        )}
        {info.variant === 1 && (
          <>
            <rect
              x="210"
              y="-20"
              width="140"
              height="140"
              rx="28"
              transform="rotate(18 280 50)"
              fill="currentColor"
              fillOpacity="0.12"
            />
            <circle cx="48" cy="148" r="32" fill="currentColor" fillOpacity="0.1" />
          </>
        )}
        {info.variant === 2 && (
          <>
            <path
              d="M0 140 Q90 80 180 130 T320 96 L320 180 L0 180 Z"
              fill="currentColor"
              fillOpacity="0.12"
            />
            <circle cx="256" cy="44" r="24" fill="currentColor" fillOpacity="0.14" />
          </>
        )}
        {info.variant === 3 && (
          <>
            <circle
              cx="160"
              cy="90"
              r="88"
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.14"
              strokeWidth="1.5"
            />
            <circle
              cx="160"
              cy="90"
              r="56"
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.18"
              strokeWidth="1"
              strokeDasharray="6 6"
            />
          </>
        )}
      </svg>

      <div className="relative flex flex-col items-center gap-1.5">
        <div className="border-border/60 bg-card/80 flex size-11 items-center justify-center rounded-xl border shadow-xs backdrop-blur-sm">
          <Icon className="size-5" />
        </div>
        {!compact && info.source === "topic" && (
          <span className="bg-card/75 text-foreground/80 rounded-full px-2 py-0.5 text-[10px] font-medium tracking-wide backdrop-blur-sm">
            {info.label}
          </span>
        )}
      </div>
      <FileQuestion className="sr-only" />
    </div>
  );
}
