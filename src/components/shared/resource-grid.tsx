import * as React from "react";

import { ResourceCard } from "@/components/shared/resource-card";
import { cn } from "@/lib/utils";
import type { Resource } from "@/types";

interface ResourceGridProps {
  resources: Resource[];
  view?: "grid" | "list";
  className?: string;
}

/** Renders resource cards in a responsive grid or a stacked list. */
export function ResourceGrid({ resources, view = "grid", className }: ResourceGridProps) {
  return (
    <div
      className={cn(
        view === "grid"
          ? "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
          : "flex flex-col gap-3",
        className,
      )}
    >
      {resources.map((resource, index) => (
        <ResourceCard
          key={resource.id}
          resource={resource}
          variant={view}
          priority={view === "grid" ? index < 3 : index < 2}
        />
      ))}
    </div>
  );
}

/** Loading placeholder that mirrors ResourceCard geometry. */
export function ResourceGridSkeleton({
  count = 6,
  view = "grid",
}: {
  count?: number;
  view?: "grid" | "list";
}) {
  return (
    <div
      className={cn(
        view === "grid"
          ? "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
          : "flex flex-col gap-3",
      )}
      aria-hidden
    >
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          className="border-border bg-card shadow-card flex flex-col overflow-hidden rounded-xl border"
        >
          <div className="bg-muted aspect-[16/9] w-full animate-pulse" />
          <div className="flex flex-col gap-3 p-4">
            <div className="bg-muted h-4 w-4/5 animate-pulse rounded" />
            <div className="bg-muted h-3 w-full animate-pulse rounded" />
            <div className="bg-muted h-3 w-2/3 animate-pulse rounded" />
            <div className="mt-2 flex gap-2">
              <div className="bg-muted h-5 w-14 animate-pulse rounded-full" />
              <div className="bg-muted h-5 w-16 animate-pulse rounded-full" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
