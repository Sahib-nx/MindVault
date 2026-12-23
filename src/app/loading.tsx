import { ResourceGridSkeleton } from "@/components/shared/resource-grid";

export default function Loading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-live="polite">
      <div className="flex flex-col gap-2">
        <div className="bg-muted h-8 w-48 animate-pulse rounded-lg" />
        <div className="bg-muted h-4 w-full max-w-md animate-pulse rounded" />
      </div>
      <div className="bg-muted h-16 w-full animate-pulse rounded-xl" />
      <ResourceGridSkeleton count={6} />
      <span className="sr-only">Loading page…</span>
    </div>
  );
}
