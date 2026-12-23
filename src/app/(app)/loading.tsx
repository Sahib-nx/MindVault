import { ResourceGridSkeleton } from "@/components/shared/resource-grid";

/**
 * Immediate navigation boundary for all authenticated routes inside `(app)/`.
 * Prevents the previous route from appearing frozen while a sibling Server
 * Component resolves data from Supabase.
 */
export default function AppLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-live="polite">
      <div className="flex flex-col gap-2">
        <div className="bg-muted h-7 w-44 rounded-lg motion-safe:animate-pulse" />
        <div className="bg-muted h-4 w-full max-w-md rounded motion-safe:animate-pulse" />
      </div>
      <div className="bg-muted h-12 w-full rounded-xl motion-safe:animate-pulse" />
      <ResourceGridSkeleton count={6} />
      <span className="sr-only">Loading page…</span>
    </div>
  );
}
