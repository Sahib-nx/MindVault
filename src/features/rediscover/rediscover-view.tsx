"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  BellRing,
  CircleCheck,
  Compass,
  GraduationCap,
  Loader2,
  RotateCcw,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { toggleFavoriteAction, setResourceStatusAction } from "@/features/library/actions";
import type { Recommendation } from "@/features/recommendations/types";
import { RelatedResourcesDisclosure } from "@/features/recommendations/related-resources-disclosure";
import {
  dismissRecommendationAction,
  loadMoreRediscoveryAction,
  markResourceRevisitedAction,
} from "@/features/rediscover/actions";
import {
  describeRecommendationExplanation,
  RECOMMENDATION_REASON_LABELS,
  REDISCOVER_REASON_BADGE_LABELS,
  REDISCOVER_REASON_LABELS,
  REDISCOVER_SECTION_META,
} from "@/features/rediscover/labels";
import type { RediscoverItem, RediscoverSectionData } from "@/features/rediscover/types";
import {
  appendUniqueRediscoveryItems,
  type RediscoverReason,
  type RediscoverSection,
} from "@/features/rediscover/ranking";
import { ReminderDialog } from "@/features/reminders/reminder-dialog";
import { isTimeoutError, withTimeout } from "@/lib/client-request";
import { formatRelativeDate, getHostname } from "@/lib/utils";
import type { Resource } from "@/types";

const ACTION_TIMEOUT_MS = 15_000;
const LOAD_MORE_LIMIT = 6;
const MAX_EXCLUDE_IDS = 48;

function badgeVariantForReason(
  reason: RediscoverReason,
): "violet" | "secondary" | "warning" | "success" | "outline" {
  switch (reason) {
    case "never_opened":
    case "recently_saved_unexplored":
    case "varied_rediscovery":
      return "violet";
    case "continue_learning":
      return "warning";
    case "favorite_not_revisited":
    case "favorite_knowledge":
    case "marked_important":
    case "important_knowledge":
      return "secondary";
    case "has_notes":
    case "has_highlights":
      return "outline";
    case "not_seen_recently":
    default:
      return "secondary";
  }
}

function ResourceLine({ resource }: { resource: Resource }) {
  return (
    <div className="min-w-0">
      <Link
        href={`/resources/${resource.id}`}
        className="hover:text-primary line-clamp-2 text-sm font-semibold break-words hover:underline"
      >
        {resource.title}
      </Link>
      <p className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
        <span>{getHostname(resource.url) ?? "Saved link"}</span>
        <span aria-hidden>·</span>
        <span className="capitalize">{resource.type}</span>
        <span aria-hidden>·</span>
        <span>Saved {formatRelativeDate(resource.savedAt)}</span>
      </p>
    </div>
  );
}

interface PendingAction {
  id: string;
  action: string;
}

function RediscoverCard({
  resource,
  reason,
  pending,
  onFavorite,
  onLearning,
  onComplete,
  onRevisit,
  onDismiss,
}: {
  resource: Resource;
  reason: RediscoverReason;
  pending: PendingAction | null;
  onFavorite: () => void;
  onLearning: () => void;
  onComplete: () => void;
  onRevisit: () => void;
  onDismiss: () => void;
}) {
  const [reminderOpen, setReminderOpen] = React.useState(false);
  const busy = pending !== null;

  return (
    <Card className="h-full">
      <CardHeader className="gap-2 pb-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={badgeVariantForReason(reason)}>
            {REDISCOVER_REASON_BADGE_LABELS[reason]}
          </Badge>
          {resource.status === "learning" && <Badge variant="warning">Learning</Badge>}
          {resource.status === "completed" && <Badge variant="success">Completed</Badge>}
          {resource.favorite && (
            <Badge variant="secondary">
              <Star className="fill-amber-400 text-amber-400" aria-hidden />
              Favourite
            </Badge>
          )}
        </div>
        <CardTitle className="text-sm leading-snug">
          <ResourceLine resource={resource} />
        </CardTitle>
        <p className="text-muted-foreground text-[11px] leading-relaxed">
          {REDISCOVER_REASON_LABELS[reason]}
        </p>
      </CardHeader>
      <CardContent className="mt-auto flex flex-col gap-2">
        <div className="flex flex-wrap gap-1.5">
          <Button variant="outline" size="sm" asChild>
            <Link href={`/resources/${resource.id}`}>
              <ArrowUpRight />
              Open
            </Link>
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onFavorite}>
            {pending?.id === resource.id && pending.action === "favorite" ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <Star className={resource.favorite ? "fill-amber-400 text-amber-400" : undefined} />
            )}
            {resource.favorite ? "Unfavourite" : "Favourite"}
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setReminderOpen(true)}>
            <BellRing />
            Remind me
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || resource.status === "learning"}
            onClick={onLearning}
          >
            {pending?.id === resource.id && pending.action === "learning" ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <GraduationCap />
            )}
            Learning
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || resource.status === "completed"}
            onClick={onComplete}
          >
            {pending?.id === resource.id && pending.action === "complete" ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <CircleCheck />
            )}
            Complete
          </Button>
        </div>
        <div className="border-border/70 flex flex-wrap items-center justify-between gap-2 border-t pt-2">
          <RelatedResourcesDisclosure resourceId={resource.id} resourceTitle={resource.title} />
          <div className="flex flex-wrap gap-1.5">
            <Button variant="ghost" size="sm" disabled={busy} onClick={onRevisit}>
              {pending?.id === resource.id && pending.action === "revisit" ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <RotateCcw />
              )}
              Revisited
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={onDismiss}
              aria-label={`Dismiss ${resource.title} from rediscovery`}
            >
              {pending?.id === resource.id && pending.action === "dismiss" ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <X />
              )}
              Dismiss
            </Button>
          </div>
        </div>
      </CardContent>
      <ReminderDialog open={reminderOpen} onOpenChange={setReminderOpen} resourceId={resource.id} />
    </Card>
  );
}

export function RediscoverView({
  initialSections,
  storageReady,
  loadError = false,
  recommendations,
  recommendationsStorageReady,
  recommendationsError = false,
  usedEmbeddings = false,
}: {
  initialSections: RediscoverSectionData[];
  storageReady: boolean;
  loadError?: boolean;
  recommendations: Recommendation[];
  recommendationsStorageReady: boolean;
  recommendationsError?: boolean;
  usedEmbeddings?: boolean;
}) {
  const router = useRouter();
  const [isRefreshing, startRefresh] = React.useTransition();

  const [sections, setSections] = React.useState(initialSections);
  const [recommendationItems, setRecommendationItems] = React.useState(recommendations);
  const [storageMissing, setStorageMissing] = React.useState(!storageReady);
  const [pending, setPending] = React.useState<PendingAction | null>(null);
  const [loadingMore, setLoadingMore] = React.useState<Partial<Record<RediscoverSection, boolean>>>(
    {},
  );
  const [loadMoreErrors, setLoadMoreErrors] = React.useState<
    Partial<Record<RediscoverSection, string | null>>
  >({});

  const sectionsRef = React.useRef(initialSections);
  const recommendationsRef = React.useRef(recommendations);
  const mountedRef = React.useRef(true);
  const seqBySection = React.useRef<Partial<Record<RediscoverSection, number>>>({});
  const pendingRef = React.useRef<PendingAction | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect */
  React.useEffect(() => {
    sectionsRef.current = initialSections;
    setSections(initialSections);
    setStorageMissing(!storageReady);
  }, [initialSections, storageReady]);

  React.useEffect(() => {
    recommendationsRef.current = recommendations;
    setRecommendationItems(recommendations);
  }, [recommendations]);
  /* eslint-enable react-hooks/set-state-in-effect */

  React.useEffect(() => {
    mountedRef.current = true;
    const seq = seqBySection.current;
    return () => {
      mountedRef.current = false;
      for (const key of Object.keys(seq) as RediscoverSection[]) {
        seq[key] = (seq[key] ?? 0) + 1;
      }
    };
  }, []);

  const retry = () => {
    startRefresh(() => router.refresh());
  };

  const removeResource = React.useCallback((resourceId: string) => {
    const nextSections = sectionsRef.current
      .map((section) => ({
        ...section,
        items: section.items.filter((item) => item.resource.id !== resourceId),
      }))
      .filter((section) => section.items.length > 0 || section.hasMore);
    sectionsRef.current = nextSections;
    setSections(nextSections);

    if (recommendationsRef.current.some((item) => item.resource.id === resourceId)) {
      const nextRecommendations = recommendationsRef.current.filter(
        (item) => item.resource.id !== resourceId,
      );
      recommendationsRef.current = nextRecommendations;
      setRecommendationItems(nextRecommendations);
    }

    // Invalidate any in-flight "load more" request so a stale page cannot
    // re-introduce a dismissed or revisited resource.
    const current = seqBySection.current;
    for (const key of Object.keys(current) as RediscoverSection[]) {
      current[key] = (current[key] ?? 0) + 1;
    }
    setLoadingMore({});
  }, []);

  const runResourceAction = async (
    resourceId: string,
    actionKey: string,
    action: () => Promise<{ ok: boolean; error?: string }>,
    successTitle: string,
    options: { removeFromFeed?: boolean } = {},
  ) => {
    if (pendingRef.current) return;
    const nextPending = { id: resourceId, action: actionKey };
    pendingRef.current = nextPending;
    setPending(nextPending);
    try {
      const result = await withTimeout(action(), ACTION_TIMEOUT_MS);
      if (!result.ok) {
        toast.error(result.error ?? "Could not update the resource.");
        return;
      }
      if (options.removeFromFeed) removeResource(resourceId);
      toast.success(successTitle);
      router.refresh();
    } catch (caught) {
      toast.error(
        isTimeoutError(caught)
          ? "That took too long. Check your connection and try again."
          : "Could not update the resource. Check your connection and try again.",
      );
    } finally {
      pendingRef.current = null;
      if (mountedRef.current) setPending(null);
    }
  };

  const loadMore = async (section: RediscoverSection) => {
    const currentSection = sectionsRef.current.find((item) => item.section === section);
    if (!currentSection || loadingMore[section]) return;

    const seq = (seqBySection.current[section] ?? 0) + 1;
    seqBySection.current[section] = seq;
    setLoadingMore((prev) => ({ ...prev, [section]: true }));
    setLoadMoreErrors((prev) => ({ ...prev, [section]: null }));

    let offset = currentSection.nextOffset;
    let hasMore = currentSection.hasMore;
    let storageAvailable = true;

    const shown = new Set<string>();
    for (const item of sectionsRef.current) {
      for (const entry of item.items) shown.add(entry.resource.id);
    }
    for (const item of recommendationsRef.current) shown.add(item.resource.id);

    const collected: RediscoverItem[] = [];

    try {
      // A page can contain resources already shown elsewhere after duplicate
      // suppression; at most two bounded pages are fetched per click so the
      // button still makes visible progress without unbounded requests.
      for (let attempt = 0; attempt < 2 && hasMore; attempt += 1) {
        const result = await withTimeout(
          loadMoreRediscoveryAction({
            section,
            offset,
            limit: LOAD_MORE_LIMIT,
            excludeIds: Array.from(shown).slice(0, MAX_EXCLUDE_IDS),
          }),
          ACTION_TIMEOUT_MS,
        );
        if (!mountedRef.current || seqBySection.current[section] !== seq) return;
        if (!result.ok || !result.data) {
          throw new Error(result.error ?? "Could not load more rediscovery items. Try again.");
        }
        const data = result.data;
        storageAvailable = data.storageReady;
        offset = data.nextOffset;
        hasMore = data.hasMore;
        const merged = appendUniqueRediscoveryItems([], data.items, shown);
        for (const item of merged.items) {
          shown.add(item.resource.id);
          collected.push(item);
        }
        if (merged.added > 0 || !data.hasMore) break;
      }

      if (!mountedRef.current || seqBySection.current[section] !== seq) return;

      if (!storageAvailable) setStorageMissing(true);

      const nextSections = sectionsRef.current.map((entry) => {
        if (entry.section !== section) return entry;
        if (collected.length === 0) {
          return { ...entry, nextOffset: offset, hasMore };
        }
        const otherIds = new Set<string>();
        for (const other of sectionsRef.current) {
          if (other.section === section) continue;
          for (const item of other.items) otherIds.add(item.resource.id);
        }
        for (const item of recommendationsRef.current) otherIds.add(item.resource.id);
        const merged = appendUniqueRediscoveryItems(entry.items, collected, otherIds);
        return {
          ...entry,
          items: merged.items,
          nextOffset: offset,
          hasMore,
        };
      });
      sectionsRef.current = nextSections;
      setSections(nextSections);
    } catch (caught) {
      if (!mountedRef.current || seqBySection.current[section] !== seq) return;
      const message = isTimeoutError(caught)
        ? "Loading more took too long. Try again."
        : caught instanceof Error && caught.message
          ? caught.message
          : "Could not load more items. Check your connection and try again.";
      setLoadMoreErrors((prev) => ({ ...prev, [section]: message }));
    } finally {
      if (mountedRef.current && seqBySection.current[section] === seq) {
        setLoadingMore((prev) => ({ ...prev, [section]: false }));
      }
    }
  };

  const hasVisibleSections = sections.some((section) => section.items.length > 0);
  const showEmptyState =
    !loadError &&
    !storageMissing &&
    !hasVisibleSections &&
    recommendationItems.length === 0 &&
    recommendationsStorageReady &&
    !recommendationsError;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Rediscover"
        title="Worth a second look"
        description="Useful things you saved and may have forgotten, plus explanations for related resources from your own library. Suggestions are stable for the day where they use a daily seed, and nothing is invented about your reading activity."
        actions={
          <Button variant="outline" size="sm" onClick={retry} disabled={isRefreshing}>
            {isRefreshing ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <RotateCcw aria-hidden />
            )}
            Refresh
          </Button>
        }
      />

      {loadError && (
        <Card className="border-destructive/35 bg-destructive/5 p-4" role="alert">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="text-sm font-semibold">Could not load rediscovery</p>
              <p className="text-muted-foreground text-xs leading-relaxed">
                Your library still works. Check your connection and try again.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={retry} disabled={isRefreshing}>
              {isRefreshing && <Loader2 className="animate-spin" aria-hidden />}
              Try again
            </Button>
          </div>
        </Card>
      )}

      {!loadError && storageMissing && (
        <Card className="border-amber-500/30 bg-amber-500/5 p-4">
          <p className="text-sm leading-relaxed text-amber-800 dark:text-amber-200">
            Some rediscovery features need the latest database migration. Apply it in Supabase to
            enable every section, dismiss/revisit feedback and recommendation filtering. Your
            library keeps working without it.
          </p>
        </Card>
      )}

      {!loadError &&
        sections.map((section) => {
          if (section.items.length === 0 && !section.hasMore) return null;
          const meta = REDISCOVER_SECTION_META[section.section];
          const isLoading = Boolean(loadingMore[section.section]);
          const error = loadMoreErrors[section.section];
          return (
            <section
              key={section.section}
              aria-labelledby={`rediscover-${section.section}`}
              className="flex flex-col gap-3"
            >
              <div className="space-y-1">
                <h2
                  id={`rediscover-${section.section}`}
                  className="text-lg font-semibold tracking-tight"
                >
                  {meta.title}
                </h2>
                <p className="text-muted-foreground text-sm">{meta.description}</p>
              </div>

              {section.items.length > 0 && (
                <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {section.items.map(({ resource, reason }) => (
                    <li key={resource.id} className="min-w-0">
                      <RediscoverCard
                        resource={resource}
                        reason={reason}
                        pending={pending}
                        onFavorite={() =>
                          void runResourceAction(
                            resource.id,
                            "favorite",
                            () =>
                              toggleFavoriteAction({
                                id: resource.id,
                                favorite: !resource.favorite,
                              }),
                            resource.favorite ? "Removed from favourites" : "Added to favourites",
                          )
                        }
                        onLearning={() =>
                          void runResourceAction(
                            resource.id,
                            "learning",
                            () => setResourceStatusAction({ id: resource.id, status: "learning" }),
                            "Marked as learning",
                          )
                        }
                        onComplete={() =>
                          void runResourceAction(
                            resource.id,
                            "complete",
                            () => setResourceStatusAction({ id: resource.id, status: "completed" }),
                            "Marked as completed",
                          )
                        }
                        onRevisit={() =>
                          void runResourceAction(
                            resource.id,
                            "revisit",
                            () => markResourceRevisitedAction({ resourceId: resource.id }),
                            "Marked as revisited",
                            { removeFromFeed: true },
                          )
                        }
                        onDismiss={() =>
                          void runResourceAction(
                            resource.id,
                            "dismiss",
                            () => dismissRecommendationAction({ resourceId: resource.id }),
                            "Dismissed from rediscovery",
                            { removeFromFeed: true },
                          )
                        }
                      />
                    </li>
                  ))}
                </ul>
              )}

              {error && (
                <div role="alert" className="flex flex-wrap items-center gap-2">
                  <p className="text-destructive text-xs font-medium">{error}</p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void loadMore(section.section)}
                    disabled={isLoading}
                  >
                    Try again
                  </Button>
                </div>
              )}

              {section.hasMore && !error && (
                <div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void loadMore(section.section)}
                    disabled={isLoading}
                  >
                    {isLoading ? (
                      <Loader2 className="animate-spin" aria-hidden />
                    ) : (
                      <Compass aria-hidden />
                    )}
                    {isLoading ? "Loading…" : `Load more from ${meta.title.toLowerCase()}`}
                  </Button>
                </div>
              )}
            </section>
          );
        })}

      {showEmptyState && (
        <EmptyState
          icon={<Compass />}
          title="Nothing to rediscover yet"
          description="Rediscovery fills up as you save resources, mark some in progress or favourite items, add notes or highlights, and come back later. Older items you have not opened recently appear here automatically."
        />
      )}

      {!loadError && !storageMissing && !hasVisibleSections && recommendationItems.length > 0 && (
        <p className="text-muted-foreground text-sm">
          No forgotten or in-progress resources yet. Recommendations from your library are below.
        </p>
      )}

      {!recommendationsError && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="text-primary size-4" aria-hidden />
              Recommended from your library
            </CardTitle>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {usedEmbeddings
                ? "Related resources from your own library. Some matches use your active embedding space; the rest use shared tags, collections and resource type. No AI provider is called to build this list."
                : "Related resources from your own library, explained by shared tags, collections and resource type. No AI provider is called to build this list."}
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {!recommendationsStorageReady && recommendationItems.length === 0 && (
              <p className="text-muted-foreground text-xs leading-relaxed">
                Recommendations need the latest database migration. Apply it in Supabase, then
                refresh. Your library keeps working without it.
              </p>
            )}

            {recommendationsStorageReady && recommendationItems.length === 0 && (
              <p className="text-muted-foreground text-xs leading-relaxed">
                No recommendations yet. Save a few related resources, add tags or collections, or
                favourite and mark items in progress so there are real signals to explain matches
                from.
              </p>
            )}

            {recommendationItems.length > 0 && (
              <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {recommendationItems.map(({ resource, reason, explanation }) => (
                  <li
                    key={resource.id}
                    className="border-border bg-background/40 flex flex-col gap-2 rounded-lg border p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <ResourceLine resource={resource} />
                      <Badge variant="outline" className="shrink-0">
                        {RECOMMENDATION_REASON_LABELS[reason]}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground text-[11px] leading-relaxed">
                      {describeRecommendationExplanation(explanation)}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <RelatedResourcesDisclosure
                        resourceId={resource.id}
                        resourceTitle={resource.title}
                      />
                      <div className="flex flex-wrap gap-1.5">
                        <Button variant="ghost" size="sm" asChild>
                          <Link href={`/resources/${resource.id}`}>
                            <ArrowUpRight />
                            Open
                          </Link>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={pending !== null}
                          onClick={() =>
                            void runResourceAction(
                              resource.id,
                              "dismiss",
                              () => dismissRecommendationAction({ resourceId: resource.id }),
                              "Dismissed from recommendations",
                              { removeFromFeed: true },
                            )
                          }
                          aria-label={`Dismiss recommendation ${resource.title}`}
                        >
                          {pending?.id === resource.id ? (
                            <Loader2 className="animate-spin" aria-hidden />
                          ) : (
                            <X aria-hidden />
                          )}
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {recommendationsError && (
        <Card className="border-destructive/35 bg-destructive/5 p-4" role="alert">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="text-sm font-semibold">Could not load recommendations</p>
              <p className="text-muted-foreground text-xs leading-relaxed">
                Rediscovery still works. Check your connection and try again.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={retry} disabled={isRefreshing}>
              {isRefreshing && <Loader2 className="animate-spin" aria-hidden />}
              Try again
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
