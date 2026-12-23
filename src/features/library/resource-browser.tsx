"use client";

import * as React from "react";
import {
  AlertTriangle,
  FilterX,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";

import { ResourceGrid, ResourceGridSkeleton } from "@/components/shared/resource-grid";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { loadResourcesAction } from "@/features/library/actions";
import { useLibrary } from "@/features/library/library-provider";
import type { ResourceFilters, ResourceListResult, ResourceSort } from "@/features/library/types";
import { isTimeoutError, withTimeout } from "@/lib/client-request";
import { resourceTypeMeta, resourceTypes } from "@/lib/resource-meta";
import { cn, pluralize } from "@/lib/utils";
import type { Resource, ResourceType } from "@/types";

interface ResourceBrowserProps {
  /** First page loaded on the server. */
  initial: ResourceListResult;
  /** Base filters for this page (preset, fixed collection, sort). */
  filters: ResourceFilters;
  searchPlaceholder?: string;
  emptyTitle: string;
  emptyDescription: string;
  emptyIcon?: React.ReactNode;
  /** When set, empty states and toolbars show a "Save resource" button. */
  allowSave?: boolean;
  showCollectionFilter?: boolean;
  showTagFilter?: boolean;
  /** Fixed collection page: keeps the collection filter locked. */
  fixedCollectionId?: string | null;
  pageSize?: number;
  className?: string;
}

const VIEW_STORAGE_KEY = "mindvault.resource.view.v1";
const REQUEST_TIMEOUT_MS = 30_000;

const SORT_LABELS: Record<ResourceSort, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  updated: "Recently updated",
  title: "Title A–Z",
};

/**
 * Database-backed resource list. Text search, type, collection, tag and sort
 * filters run on the server through Supabase. Results load in pages with a
 * "Load more" button.
 */
export function ResourceBrowser({
  initial,
  filters,
  searchPlaceholder = "Search in this view…",
  emptyTitle,
  emptyDescription,
  emptyIcon,
  allowSave = true,
  showCollectionFilter = true,
  showTagFilter = true,
  fixedCollectionId = null,
  pageSize = 24,
  className,
}: ResourceBrowserProps) {
  const { collections, tags, openSaveDialog } = useLibrary();
  const idPrefix = React.useId();
  const fieldId = (name: string) => `${idPrefix}-${name}`;

  const [resources, setResources] = React.useState<Resource[]>(initial.resources);
  const [total, setTotal] = React.useState(initial.total);
  const [loading, setLoading] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = React.useState<string | null>(null);

  const [text, setText] = React.useState(filters.text ?? "");
  const [type, setType] = React.useState<ResourceType | "all">(filters.type ?? "all");
  const [collectionId, setCollectionId] = React.useState<string>(
    showCollectionFilter ? (filters.collectionId ?? "all") : "all",
  );
  const [tagId, setTagId] = React.useState<string>(filters.tagId ?? "all");
  const [sort, setSort] = React.useState<ResourceSort>(filters.sort ?? "newest");
  const [view, setView] = React.useState<"grid" | "list">("grid");
  const [viewLoaded, setViewLoaded] = React.useState(false);

  // Remember the grid/list choice in this browser.
  React.useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(VIEW_STORAGE_KEY);
    } catch {
      stored = null;
    }
    /* eslint-disable react-hooks/set-state-in-effect */
    if (stored === "grid" || stored === "list") setView(stored);
    setViewLoaded(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  React.useEffect(() => {
    if (!viewLoaded) return;
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, view);
    } catch {
      // Storage can be unavailable; the view still works for this visit.
    }
  }, [view, viewLoaded]);

  const buildFilters = React.useCallback(
    (
      overrides?: Partial<{
        text: string;
        type: ResourceType | "all";
        tagId: string;
        collectionId: string;
        sort: ResourceSort;
      }>,
    ): ResourceFilters => {
      const nextText = overrides?.text ?? text;
      const nextType = overrides?.type ?? type;
      const nextTag = overrides?.tagId ?? tagId;
      const nextCollection = overrides?.collectionId ?? collectionId;
      const nextSort = overrides?.sort ?? sort;
      return {
        ...filters,
        text: nextText.trim() || undefined,
        type: nextType,
        tagId: nextTag === "all" ? null : nextTag,
        collectionId: fixedCollectionId ?? (nextCollection === "all" ? null : nextCollection),
        sort: nextSort,
      };
    },
    [filters, text, type, tagId, collectionId, sort, fixedCollectionId],
  );

  const requestId = React.useRef(0);
  const loadMoreSeq = React.useRef(0);
  const loadingMoreRef = React.useRef(false);

  // Ignore late responses after the browser leaves this view.
  React.useEffect(() => {
    return () => {
      requestId.current += 1;
      loadMoreSeq.current += 1;
    };
  }, []);

  const fetchFirstPage = React.useCallback(
    async (nextFilters: ResourceFilters) => {
      const id = ++requestId.current;
      loadMoreSeq.current += 1;
      loadingMoreRef.current = false;
      setLoading(true);
      setLoadingMore(false);
      setLoadError(null);
      setLoadMoreError(null);
      try {
        const result = await withTimeout(
          loadResourcesAction({
            filters: nextFilters,
            offset: 0,
            limit: pageSize,
          }),
          REQUEST_TIMEOUT_MS,
          "Loading resources took too long. Check your connection and try again.",
        );
        if (id !== requestId.current) return;
        if (result.ok && result.data) {
          setResources(result.data.resources);
          setTotal(result.data.total);
        } else {
          setLoadError(result.error ?? "Could not load resources. Try again.");
        }
      } catch (caught) {
        if (id === requestId.current) {
          setLoadError(
            isTimeoutError(caught)
              ? "Loading resources took too long. Check your connection and try again."
              : "Could not reach the library. Check your connection and try again.",
          );
        }
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [pageSize],
  );

  // Keep state in sync when the server sends a new page (for example after a
  // save or delete). Reload with the current local filters.
  const initialKey = React.useMemo(
    () =>
      [
        initial.total,
        initial.resources
          .map(
            (resource) =>
              `${resource.id}:${resource.status}:${resource.favorite}:${resource.updatedAt}`,
          )
          .join(","),
        JSON.stringify(filters),
      ].join("|"),
    [initial, filters],
  );
  const lastInitialKey = React.useRef(initialKey);
  React.useEffect(() => {
    if (lastInitialKey.current === initialKey) return;
    lastInitialKey.current = initialKey;
    const timer = window.setTimeout(() => {
      void fetchFirstPage(buildFilters());
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialKey, fetchFirstPage, buildFilters]);

  // Reload immediately when discrete filters (type, collection, tag, sort)
  // change, and debounce free-text search by 300ms to avoid per-keystroke
  // queries. The first render uses the server-provided initial page; ref
  // signatures prevent duplicate requests under StrictMode double effects.
  const discreteFilterKey = `${type}|${tagId}|${collectionId}|${sort}`;
  const trimmedText = text.trim();
  const lastDiscreteFilterKey = React.useRef(discreteFilterKey);
  const lastTextKey = React.useRef(trimmedText);
  React.useEffect(() => {
    const discreteChanged = discreteFilterKey !== lastDiscreteFilterKey.current;
    const textChanged = trimmedText !== lastTextKey.current;
    if (!discreteChanged && !textChanged) return;
    lastDiscreteFilterKey.current = discreteFilterKey;
    lastTextKey.current = trimmedText;
    const delay = discreteChanged ? 0 : 300;
    const timer = window.setTimeout(() => {
      void fetchFirstPage(buildFilters());
    }, delay);
    return () => window.clearTimeout(timer);
  }, [discreteFilterKey, trimmedText, buildFilters, fetchFirstPage]);

  const loadMore = async () => {
    if (loadingMoreRef.current || loading || resources.length >= total) return;
    loadingMoreRef.current = true;
    const id = requestId.current;
    const token = ++loadMoreSeq.current;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const result = await withTimeout(
        loadResourcesAction({
          filters: buildFilters(),
          offset: resources.length,
          limit: pageSize,
        }),
        REQUEST_TIMEOUT_MS,
        "Loading more resources took too long. Check your connection and try again.",
      );
      if (id !== requestId.current || token !== loadMoreSeq.current) return;
      if (result.ok && result.data) {
        setResources((current) => {
          const seen = new Set(current.map((item) => item.id));
          return [...current, ...result.data!.resources.filter((item) => !seen.has(item.id))];
        });
        setTotal(result.data.total);
      } else {
        setLoadMoreError(result.error ?? "Could not load more resources. Try again.");
      }
    } catch (caught) {
      if (id === requestId.current && token === loadMoreSeq.current) {
        setLoadMoreError(
          isTimeoutError(caught)
            ? "Loading more resources took too long. Check your connection and try again."
            : "Could not reach the library. Check your connection and try again.",
        );
      }
    } finally {
      if (token === loadMoreSeq.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  };

  const hasActiveFilters =
    text.trim() !== "" ||
    type !== "all" ||
    tagId !== "all" ||
    sort !== "newest" ||
    (showCollectionFilter && collectionId !== "all");

  const clearFilters = () => {
    setText("");
    setType("all");
    setTagId("all");
    setSort("newest");
    if (showCollectionFilter) setCollectionId("all");
  };

  return (
    <div className={cn("flex flex-col gap-5", className)}>
      {/* Toolbar */}
      <div className="border-border bg-card shadow-card flex flex-col gap-3 rounded-xl border p-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          <label htmlFor={fieldId("search")} className="sr-only">
            {searchPlaceholder}
          </label>
          <input
            id={fieldId("search")}
            type="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={searchPlaceholder}
            autoComplete="off"
            className="border-input bg-background placeholder:text-muted-foreground/75 focus-visible:border-ring focus-visible:ring-ring/30 h-9 w-full rounded-lg border pr-3 pl-9 text-sm shadow-xs outline-none focus-visible:ring-2"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-[calc(50%-0.25rem)] sm:w-36">
            <label htmlFor={fieldId("type")} className="sr-only">
              Filter by type
            </label>
            <Select
              id={fieldId("type")}
              value={type}
              onChange={(event) => setType(event.target.value as ResourceType | "all")}
            >
              <option value="all">All types</option>
              {resourceTypes.map((item) => (
                <option key={item} value={item}>
                  {resourceTypeMeta[item].label}
                </option>
              ))}
            </Select>
          </div>

          {showCollectionFilter && (
            <div className="w-[calc(50%-0.25rem)] sm:w-44">
              <label htmlFor={fieldId("collection")} className="sr-only">
                Filter by collection
              </label>
              <Select
                id={fieldId("collection")}
                value={collectionId}
                onChange={(event) => setCollectionId(event.target.value)}
              >
                <option value="all">All collections</option>
                {collections.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.name}
                  </option>
                ))}
              </Select>
            </div>
          )}

          {showTagFilter && (
            <div className="w-[calc(50%-0.25rem)] sm:w-40">
              <label htmlFor={fieldId("tag")} className="sr-only">
                Filter by tag
              </label>
              <Select
                id={fieldId("tag")}
                value={tagId}
                onChange={(event) => setTagId(event.target.value)}
              >
                <option value="all">All tags</option>
                {tags.map((tag) => (
                  <option key={tag.id} value={tag.id}>
                    #{tag.name}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div className="w-[calc(50%-0.25rem)] sm:w-44">
            <label htmlFor={fieldId("sort")} className="sr-only">
              Sort resources
            </label>
            <Select
              id={fieldId("sort")}
              value={sort}
              onChange={(event) => setSort(event.target.value as ResourceSort)}
            >
              {(Object.keys(SORT_LABELS) as ResourceSort[]).map((value) => (
                <option key={value} value={value}>
                  {SORT_LABELS[value]}
                </option>
              ))}
            </Select>
          </div>

          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              <FilterX />
              Clear
            </Button>
          )}

          <div
            className="border-border bg-background flex items-center gap-0.5 rounded-lg border p-0.5"
            role="group"
            aria-label="View mode"
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant={view === "grid" ? "secondary" : "ghost"}
                  size="icon-sm"
                  aria-label="Grid view"
                  aria-pressed={view === "grid"}
                  onClick={() => setView("grid")}
                >
                  <LayoutGrid />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Grid view</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant={view === "list" ? "secondary" : "ghost"}
                  size="icon-sm"
                  aria-label="List view"
                  aria-pressed={view === "list"}
                  onClick={() => setView("list")}
                >
                  <List />
                </Button>
              </TooltipTrigger>
              <TooltipContent>List view</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>

      {/* Result count */}
      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-sm">
        <p aria-live="polite" className="flex items-center gap-2">
          {loading && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
          {hasActiveFilters ? (
            <>
              <span className="text-foreground font-medium">{total}</span>{" "}
              {total === 1 ? "resource matches" : "resources match"} your filters
            </>
          ) : (
            pluralize(total, "resource")
          )}
        </p>
        {allowSave && total > 0 && (
          <Button
            size="sm"
            onClick={() => openSaveDialog(fixedCollectionId)}
            className="hidden sm:inline-flex"
          >
            <Plus />
            Save resource
          </Button>
        )}
      </div>

      {loadError && !loading && resources.length > 0 && (
        <div
          role="alert"
          className="border-destructive/30 bg-destructive/5 flex flex-col gap-2 rounded-xl border p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-destructive flex items-start gap-2 font-medium">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{loadError}</span>
          </p>
          <Button
            variant="outline"
            size="sm"
            className="w-fit shrink-0"
            onClick={() => void fetchFirstPage(buildFilters())}
          >
            <RefreshCw />
            Try again
          </Button>
        </div>
      )}

      {loading ? (
        <ResourceGridSkeleton count={6} view={view} />
      ) : loadError && resources.length === 0 ? (
        <EmptyState
          icon={<AlertTriangle />}
          title="Could not load resources"
          description={loadError}
          action={
            <Button variant="outline" onClick={() => void fetchFirstPage(buildFilters())}>
              <RefreshCw />
              Try again
            </Button>
          }
        />
      ) : resources.length > 0 ? (
        <>
          <ResourceGrid resources={resources} view={view} />
          {loadMoreError && (
            <p
              role="alert"
              className="text-destructive flex flex-wrap items-center justify-center gap-2 text-center text-xs font-medium"
            >
              {loadMoreError}
              <Button
                variant="outline"
                size="sm"
                onClick={() => void loadMore()}
                disabled={loadingMore}
              >
                <RefreshCw />
                Try again
              </Button>
            </p>
          )}
          {resources.length < total && (
            <div className="flex flex-col items-center gap-2 pt-1">
              <Button variant="outline" onClick={() => void loadMore()} disabled={loadingMore}>
                {loadingMore ? <Loader2 className="animate-spin" /> : null}
                {loadingMore ? "Loading…" : "Load more"}
              </Button>
              <p className="text-muted-foreground text-xs">
                Showing {resources.length} of {total}
              </p>
            </div>
          )}
        </>
      ) : hasActiveFilters ? (
        <EmptyState
          icon={<Search />}
          title="No resources match these filters"
          description="Try a different keyword, or clear the filters to see everything in this view."
          action={
            <Button variant="outline" onClick={clearFilters}>
              <FilterX />
              Clear filters
            </Button>
          }
        />
      ) : (
        <EmptyState
          icon={emptyIcon}
          title={emptyTitle}
          description={emptyDescription}
          action={
            allowSave ? (
              <Button onClick={() => openSaveDialog(fixedCollectionId)}>
                <Plus />
                Save a resource
              </Button>
            ) : undefined
          }
        />
      )}
    </div>
  );
}
