"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronDown, ChevronUp, Loader2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { loadRelatedResourcesAction } from "@/features/recommendations/actions";
import type { Recommendation } from "@/features/recommendations/types";
import {
  describeRecommendationExplanation,
  RECOMMENDATION_REASON_LABELS,
} from "@/features/rediscover/labels";
import { isTimeoutError, withTimeout } from "@/lib/client-request";

/**
 * On-demand related resources for one card. Requests are bounded, ignore stale
 * responses after unmount/retry, and show loading, empty, migration and error
 * states inline without blocking the rest of the page.
 */
export function RelatedResourcesDisclosure({
  resourceId,
  resourceTitle,
}: {
  resourceId: string;
  resourceTitle: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<Recommendation[]>([]);
  const [storageReady, setStorageReady] = React.useState(true);
  const requestSeq = React.useRef(0);
  const mounted = React.useRef(true);
  const panelId = React.useId();

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestSeq.current += 1;
    };
  }, []);

  const load = React.useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const result = await withTimeout(
        loadRelatedResourcesAction({ resourceId, limit: 4 }),
        15_000,
      );
      if (!mounted.current || seq !== requestSeq.current) return;
      if (!result.ok || !result.data) {
        setError(result.error ?? "Could not load related resources. Try again.");
        return;
      }
      setItems(result.data.items);
      setStorageReady(result.data.storageReady);
      setLoaded(true);
    } catch (caught) {
      if (!mounted.current || seq !== requestSeq.current) return;
      setError(
        isTimeoutError(caught)
          ? "Loading related resources took too long. Try again."
          : "Could not load related resources. Check your connection and try again.",
      );
    } finally {
      if (mounted.current && seq === requestSeq.current) setLoading(false);
    }
  }, [resourceId]);

  const toggle = () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen && !loaded && !loading) void load();
  };

  return (
    <div className="min-w-0">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={panelId}
      >
        {loading ? <Loader2 className="animate-spin" aria-hidden /> : null}
        Related
        {open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
      </Button>
      {open && (
        <div
          id={panelId}
          className="border-border bg-background/50 mt-2 flex flex-col gap-2 rounded-lg border p-3"
        >
          {loading && (
            <p role="status" aria-live="polite" className="text-muted-foreground text-xs">
              Finding related resources for “{resourceTitle}”…
            </p>
          )}
          {error && (
            <div role="alert" className="flex flex-col items-start gap-2">
              <p className="text-destructive text-xs font-medium">{error}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void load()}
                disabled={loading}
              >
                Try again
              </Button>
            </div>
          )}
          {!loading && !error && loaded && !storageReady && (
            <p className="text-muted-foreground text-xs leading-relaxed">
              Related resources need the latest database migration. Your library keeps working
              without it.
            </p>
          )}
          {!loading && !error && loaded && storageReady && items.length === 0 && (
            <p className="text-muted-foreground text-xs leading-relaxed">
              No related resources yet. Add tags or collections, or build embeddings, and related
              items appear here.
            </p>
          )}
          {!loading && !error && items.length > 0 && (
            <ul className="flex flex-col gap-2">
              {items.map((item) => (
                <li
                  key={item.resource.id}
                  className="border-border/70 bg-card flex flex-col gap-1 rounded-md border p-2"
                >
                  <Link
                    href={`/resources/${item.resource.id}`}
                    className="hover:text-primary flex items-start justify-between gap-2 text-xs font-semibold break-words hover:underline"
                  >
                    <span className="min-w-0">{item.resource.title}</span>
                    <ArrowUpRight className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  </Link>
                  <p className="text-muted-foreground text-[11px] leading-relaxed">
                    {describeRecommendationExplanation(item.explanation)}
                  </p>
                  <Badge variant="outline" className="w-fit text-[10px]">
                    {RECOMMENDATION_REASON_LABELS[item.reason]}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
