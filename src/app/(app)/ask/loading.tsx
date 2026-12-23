export default function AskRouteLoading() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-live="polite">
      <div className="bg-muted h-7 w-48 rounded-lg motion-safe:animate-pulse" />
      <div className="border-border bg-card flex h-[calc(100dvh-12.5rem)] min-h-[360px] flex-col rounded-2xl border p-4">
        <div className="flex flex-1 flex-col gap-3">
          <div className="bg-muted h-14 w-3/4 rounded-xl motion-safe:animate-pulse" />
          <div className="bg-muted ml-auto h-12 w-2/5 rounded-xl motion-safe:animate-pulse" />
        </div>
        <div className="bg-muted h-12 w-full rounded-xl motion-safe:animate-pulse" />
      </div>
      <span className="sr-only">Loading Ask MindVault…</span>
    </div>
  );
}
