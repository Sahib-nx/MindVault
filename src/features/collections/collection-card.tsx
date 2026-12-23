import Link from "next/link";
import { ArrowUpRight, FolderKanban } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { collectionColorMap, collectionIconMap } from "@/lib/resource-meta";
import { cn, formatRelativeDate, pluralize } from "@/lib/utils";
import type { Collection } from "@/types";

interface CollectionCardProps {
  collection: Collection;
  resourceCount: number;
  className?: string;
}

export function CollectionCard({ collection, resourceCount, className }: CollectionCardProps) {
  const Icon = collectionIconMap[collection.icon];
  const color = collectionColorMap[collection.color];

  return (
    <Link
      href={`/collections/${collection.id}`}
      className={cn(
        "group border-border bg-card text-card-foreground shadow-card hover:border-primary/35 hover:shadow-pop focus-visible:ring-ring relative flex h-full flex-col overflow-hidden rounded-xl border p-5 transition-[border-color,box-shadow,transform] duration-200 outline-none hover:-translate-y-0.5 focus-visible:ring-2",
        className,
      )}
      aria-label={`Open collection: ${collection.name}`}
    >
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b to-transparent opacity-80",
          color.soft,
        )}
      />
      <div className="relative flex items-start justify-between gap-3">
        <span className={cn("flex size-11 items-center justify-center rounded-xl", color.tile)}>
          <Icon className="size-5" aria-hidden />
        </span>
        <ArrowUpRight
          className="text-muted-foreground size-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
          aria-hidden
        />
      </div>

      <h3 className="relative mt-4 line-clamp-2 text-base font-semibold tracking-tight break-words">
        {collection.name}
      </h3>
      <p className="text-muted-foreground relative mt-1.5 line-clamp-2 min-h-[2.6em] text-sm leading-relaxed">
        {collection.description || "No description yet."}
      </p>

      <div className="border-border relative mt-5 flex flex-wrap items-center justify-between gap-2 border-t pt-3.5">
        <Badge variant="secondary" className="gap-1.5">
          <FolderKanban aria-hidden />
          {pluralize(resourceCount, "resource")}
        </Badge>
        <span className="text-muted-foreground text-xs">
          Updated {formatRelativeDate(collection.updatedAt).toLowerCase()}
        </span>
      </div>
    </Link>
  );
}
