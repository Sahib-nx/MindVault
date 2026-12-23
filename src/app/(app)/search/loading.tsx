import { ResourceGridSkeleton } from "@/components/shared/resource-grid";

export default function SearchRouteLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-live="polite">
      <div className="flex flex-col gap-2">
        <div className="bg-muted h-7 w-32 rounded-lg motion-safe:animate-pulse" />
        <div className="bg-muted h-4 w-full max-w-lg rounded motion-safe:animate-pulse" />
      </div>
      <div className="bg-muted h-12 w-full rounded-xl motion-safe:animate-pulse" />
      <div className="bg-muted h-10 w-72 rounded-xl motion-safe:animate-pulse" />
      <ResourceGridSkeleton count={6} />
      <span className="sr-only">Loading search…</span>
    </div>
  );
}
