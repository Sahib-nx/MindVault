export default function ResourceDetailLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-live="polite">
      <div className="bg-muted h-8 w-28 rounded-lg motion-safe:animate-pulse" />
      <div className="border-border bg-card flex flex-col gap-4 rounded-2xl border p-4 sm:p-6">
        <div className="flex gap-2">
          <div className="bg-muted h-5 w-20 rounded-full motion-safe:animate-pulse" />
          <div className="bg-muted h-5 w-16 rounded-full motion-safe:animate-pulse" />
        </div>
        <div className="bg-muted h-8 w-3/4 rounded-lg motion-safe:animate-pulse" />
        <div className="bg-muted h-4 w-1/2 rounded motion-safe:animate-pulse" />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="bg-muted h-56 rounded-xl motion-safe:animate-pulse lg:col-span-2" />
        <div className="bg-muted h-56 rounded-xl motion-safe:animate-pulse" />
      </div>
      <span className="sr-only">Loading resource details…</span>
    </div>
  );
}
