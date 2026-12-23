"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  History,
  Info,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/shared/page-header";
import { ResourceGrid, ResourceGridSkeleton } from "@/components/shared/resource-grid";
import { SearchField } from "@/components/shared/search-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useLibrary } from "@/features/library/library-provider";
import {
  processPendingEmbeddingsAction,
  retryFailedEmbeddingsAction,
  searchLibraryAction,
} from "@/features/search/actions";
import {
  SEARCH_MODE_COOKIE,
  buildSearchUrl,
  createDefaultSearchFilters,
  isSearchMode,
  parseSearchQueryString,
} from "@/features/search/params";
import {
  SEARCH_PAGE_SIZE,
  type SearchFilters,
  type SearchInput,
  type SearchMode,
  type SearchNotice,
  type SearchResponse,
  type SearchSort,
  type SearchStatusFilter,
} from "@/features/search/types";
import { fetchWithTimeout, isTimeoutError, withTimeout } from "@/lib/client-request";
import { getSemanticAvailability } from "@/lib/embeddings/readiness";
import type { EmbeddingSettingsSummary } from "@/lib/embeddings/types";
import { resourceTypeMeta, resourceTypes } from "@/lib/resource-meta";
import { cn, pluralize } from "@/lib/utils";
import type { Resource, ResourceType } from "@/types";

const MODE_STORAGE_KEY = "mindvault.search.mode.v1";

const MODE_OPTIONS: {
  value: SearchMode;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
}[] = [
  {
    value: "keyword",
    label: "Keyword",
    description: "Exact words in titles, descriptions, links, tags and collections.",
    icon: Search,
  },
  {
    value: "semantic",
    label: "Semantic",
    description: "Meaning-based matches using embeddings from your active AI provider.",
    icon: Sparkles,
  },
  {
    value: "hybrid",
    label: "Hybrid",
    description: "Blends keyword and semantic rankings with reciprocal rank fusion.",
    icon: Layers,
  },
];

/** Suspense fallback for the search page. */
export function SearchLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-live="polite">
      <div className="bg-muted h-8 w-40 animate-pulse rounded-lg" />
      <div className="bg-muted h-12 w-full animate-pulse rounded-xl" />
      <ResourceGridSkeleton count={6} />
      <span className="sr-only">Loading search…</span>
    </div>
  );
}

interface SearchMeta {
  mode: SearchMode;
  appliedMode: SearchResponse["appliedMode"];
  semanticApplied: boolean;
  notice: SearchNotice | null;
}

interface SearchViewProps {
  initialQuery: string;
  initialMode: SearchMode;
  initialFilters: SearchFilters;
  initial: SearchResponse;
  initialSignature: string;
  hasExplicitMode: boolean;
  initialEmbeddingSummary: EmbeddingSettingsSummary;
  /** When true, fetches real embedding status non-blockingly after mount. */
  deferEmbeddingSummary?: boolean;
}

function metaFromResponse(response: SearchResponse): SearchMeta {
  return {
    mode: response.mode,
    appliedMode: response.appliedMode,
    semanticApplied: response.semanticApplied,
    notice: response.notice,
  };
}

function appliedModeLabel(meta: SearchMeta): string {
  if (meta.appliedMode === "hybrid") return "Hybrid · RRF";
  if (meta.appliedMode === "semantic") return "Semantic similarity";
  if (meta.mode === "keyword") return "Keyword match";
  return "Keyword fallback";
}

function sameSearchFilters(a: SearchFilters, b: SearchFilters): boolean {
  return (
    a.type === b.type &&
    a.collectionId === b.collectionId &&
    a.tagId === b.tagId &&
    a.favoritesOnly === b.favoritesOnly &&
    a.status === b.status &&
    a.sort === b.sort &&
    a.savedFrom === b.savedFrom &&
    a.savedTo === b.savedTo
  );
}

function activeFilterCount(filters: SearchFilters): number {
  return [
    filters.type !== "all",
    filters.collectionId !== "all",
    filters.tagId !== "all",
    filters.favoritesOnly,
    filters.status !== "all",
    filters.sort !== "relevance",
    filters.savedFrom !== null,
    filters.savedTo !== null,
  ].filter(Boolean).length;
}

function hasActiveFilters(filters: SearchFilters): boolean {
  return activeFilterCount(filters) > 0;
}

export function SearchView({
  initialQuery,
  initialMode,
  initialFilters,
  initial,
  initialSignature,
  hasExplicitMode,
  initialEmbeddingSummary,
  deferEmbeddingSummary = false,
}: SearchViewProps) {
  const router = useRouter();
  const {
    collections,
    tags,
    recentSearches,
    addRecentSearch,
    removeRecentSearch,
    clearRecentSearches,
  } = useLibrary();

  const [input, setInput] = React.useState(initialQuery);
  const [query, setQuery] = React.useState(initialQuery);
  const [mode, setMode] = React.useState<SearchMode>(initialMode);
  const [filters, setFilters] = React.useState<SearchFilters>(initialFilters);
  const [view, setView] = React.useState<"grid" | "list">("grid");
  const [filtersOpen, setFiltersOpen] = React.useState(() => hasActiveFilters(initialFilters));

  const [results, setResults] = React.useState<Resource[]>(initial.resources);
  const [total, setTotal] = React.useState(initial.total);
  const [meta, setMeta] = React.useState<SearchMeta>(() => metaFromResponse(initial));
  const [embeddingSummary, setEmbeddingSummary] =
    React.useState<EmbeddingSettingsSummary>(initialEmbeddingSummary);

  const [loadingMore, setLoadingMore] = React.useState(false);
  const [searching, setSearching] = React.useState(false);
  const [loadMoreError, setLoadMoreError] = React.useState<string | null>(null);
  const [embeddingPending, setEmbeddingPending] = React.useState<"process" | "retry" | null>(null);
  const [isPending, startTransition] = React.useTransition();

  const navigateModeRef = React.useRef<"push" | "replace">("replace");
  const pendingLocalSignatureRef = React.useRef<string | null>(null);
  const lastServerSignatureRef = React.useRef(initialSignature);
  const lastServerResponseRef = React.useRef(initial);
  const loadMoreRequestRef = React.useRef(0);
  const searchRequestRef = React.useRef(0);
  const loadingMoreRef = React.useRef(false);
  const mountedRef = React.useRef(true);
  const syncedInitialUrlRef = React.useRef(false);
  const modeInitializedRef = React.useRef(false);
  const localStateRef = React.useRef({ query, mode, filters, resultsLength: results.length });

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      searchRequestRef.current += 1;
      loadMoreRequestRef.current += 1;
    };
  }, []);

  React.useEffect(() => {
    localStateRef.current = { query, mode, filters, resultsLength: results.length };
  }, [query, mode, filters, results.length]);

  const availability = getSemanticAvailability(embeddingSummary);
  const { status, config } = embeddingSummary;
  const embeddingProviderLabel = embeddingSummary.activeProviderDisplayName ?? "No provider";
  const embeddingModelLabel = embeddingSummary.embeddingModelDisplayName ?? "No embedding model";

  // Keep the latest embedding status when the server page refreshes.
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEmbeddingSummary(initialEmbeddingSummary);
  }, [initialEmbeddingSummary]);

  // Non-blocking fetch of live embedding status so opening /search never waits
  // for user_settings, embedding counts or credential metadata.
  React.useEffect(() => {
    if (!deferEmbeddingSummary) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetchWithTimeout(
          "/api/search/status",
          { method: "GET", headers: { Accept: "application/json" } },
          { timeoutMs: 10_000, signal: controller.signal },
        );
        if (!response.ok) return;
        const payload = (await response.json()) as {
          ok?: boolean;
          data?: EmbeddingSettingsSummary;
        };
        if (controller.signal.aborted || !mountedRef.current) return;
        if (payload.ok && payload.data) {
          setEmbeddingSummary(payload.data);
        }
      } catch {
        // Keyword search remains fully usable even if status lookup fails/aborts.
      }
    })();
    return () => controller.abort();
  }, [deferEmbeddingSummary]);

  // Persist the selected mode in this browser. On the first mount, if the URL
  // did not specify a mode, prefer a stored localStorage value over the server
  // default/cookie before writing it back. The URL remains the source of truth
  // for shared links and back/forward navigation.
  React.useEffect(() => {
    if (!modeInitializedRef.current) {
      modeInitializedRef.current = true;
      if (!hasExplicitMode) {
        try {
          const stored = window.localStorage.getItem(MODE_STORAGE_KEY);
          if (isSearchMode(stored) && stored !== mode) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setMode(stored);
            return;
          }
        } catch {
          // Ignore storage failures.
        }
      }
    }
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, mode);
    } catch {
      // Storage can be unavailable; the URL still carries the mode.
    }
    try {
      // Cookie lets the server render the first search with the remembered
      // mode, avoiding an unnecessary provider embedding call on load.
      document.cookie = `${SEARCH_MODE_COOKIE}=${mode}; path=/; max-age=31536000; samesite=lax`;
    } catch {
      // Ignore cookie failures; mode still persists in the URL.
    }
  }, [mode, hasExplicitMode]);

  // Add a directly-opened query to recent searches once.
  React.useEffect(() => {
    if (initialQuery.trim()) addRecentSearch(initialQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runInteractiveSearch = React.useCallback(
    async (
      nextQuery: string,
      nextMode: SearchMode,
      nextFilters: SearchFilters,
      targetUrl: string,
    ) => {
      const trimmed = nextQuery.trim();
      const requestId = ++searchRequestRef.current;
      loadMoreRequestRef.current += 1;
      loadingMoreRef.current = false;
      setLoadingMore(false);
      setLoadMoreError(null);

      if (!trimmed) {
        setSearching(false);
        setResults([]);
        setTotal(0);
        setMeta({
          mode: nextMode,
          appliedMode: "keyword",
          semanticApplied: false,
          notice: null,
        });
        return;
      }

      setSearching(true);
      const inputPayload: SearchInput = {
        query: trimmed,
        mode: nextMode,
        filters: nextFilters,
        offset: 0,
        limit: SEARCH_PAGE_SIZE,
      };

      try {
        const result = await withTimeout(
          searchLibraryAction(inputPayload),
          30_000,
          "Search took too long. Check your connection and try again.",
        );
        if (!mountedRef.current || requestId !== searchRequestRef.current) return;
        const local = localStateRef.current;
        if (buildSearchUrl(local.query, local.mode, local.filters) !== targetUrl) return;

        if (!result.ok || !result.data) {
          setResults([]);
          setTotal(0);
          setMeta({
            mode: nextMode,
            appliedMode: "keyword",
            semanticApplied: false,
            notice: {
              code: "search_error",
              message: result.error ?? "Could not search your library. Try again.",
            },
          });
          return;
        }
        setResults(result.data.resources);
        setTotal(result.data.total);
        setMeta(metaFromResponse(result.data));
      } catch (error) {
        if (!mountedRef.current || requestId !== searchRequestRef.current) return;
        setResults([]);
        setTotal(0);
        setMeta({
          mode: nextMode,
          appliedMode: "keyword",
          semanticApplied: false,
          notice: {
            code: "search_error",
            message: isTimeoutError(error)
              ? "Search took too long. Check your connection and try again."
              : "Could not search your library. Try again.",
          },
        });
      } finally {
        if (mountedRef.current && requestId === searchRequestRef.current) {
          setSearching(false);
        }
      }
    },
    [],
  );

  // Restore query/mode/filters on browser back/forward and run the search
  // without forcing a full-page RSC transition.
  React.useEffect(() => {
    const onPopState = () => {
      pendingLocalSignatureRef.current = null;
      const parsed = parseSearchQueryString(window.location.search);
      const nextUrl = buildSearchUrl(parsed.query, parsed.mode, parsed.filters);
      setInput(parsed.query);
      setQuery(parsed.query);
      setMode(parsed.mode);
      setFilters(parsed.filters);
      void runInteractiveSearch(parsed.query, parsed.mode, parsed.filters, nextUrl);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [runInteractiveSearch]);

  // Apply server-rendered props for back/forward navigation and refreshes.
  React.useEffect(() => {
    const responseChanged = initial !== lastServerResponseRef.current;
    const signatureChanged = initialSignature !== lastServerSignatureRef.current;
    if (!responseChanged && !signatureChanged) return;

    lastServerResponseRef.current = initial;
    const previousSignature = lastServerSignatureRef.current;
    lastServerSignatureRef.current = initialSignature;

    const applyResults = () => {
      loadMoreRequestRef.current += 1;
      loadingMoreRef.current = false;
      setLoadingMore(false);
      setResults(initial.resources);
      setTotal(initial.total);
      setMeta(metaFromResponse(initial));
      setLoadMoreError(null);
    };

    const applyAll = () => {
      setInput(initialQuery);
      setQuery(initialQuery);
      setMode(initialMode);
      setFilters(initialFilters);
      applyResults();
    };

    if (signatureChanged) {
      const pending = pendingLocalSignatureRef.current;
      if (pending !== null) {
        if (initialSignature === pending) {
          pendingLocalSignatureRef.current = null;
          const local = localStateRef.current;
          const currentUrl = buildSearchUrl(local.query, local.mode, local.filters);
          if (currentUrl === initialSignature) applyResults();
        }
        // A stale response for an older local navigation is ignored.
        return;
      }
      // No local navigation was pending: back/forward or an external link.
      if (previousSignature !== initialSignature) applyAll();
      return;
    }

    const local = localStateRef.current;
    const currentUrl = buildSearchUrl(local.query, local.mode, local.filters);
    if (currentUrl === initialSignature) applyResults();
  }, [initial, initialSignature, initialQuery, initialMode, initialFilters]);

  // Debounce typing before updating the committed query and URL.
  React.useEffect(() => {
    const trimmed = input.trim().slice(0, 200);
    if (trimmed === query) return;
    const timer = window.setTimeout(() => {
      setQuery(trimmed);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [input, query]);

  // Sync committed search state to the URL and let the server page run the
  // search once per change (no duplicate client-side provider calls).
  React.useEffect(() => {
    const stateUrl = buildSearchUrl(query, mode, filters);
    const navMode = navigateModeRef.current;
    navigateModeRef.current = "replace";

    const parsedCurrent = parseSearchQueryString(window.location.search);
    const canonicalCurrent = buildSearchUrl(
      parsedCurrent.query,
      parsedCurrent.mode,
      parsedCurrent.filters,
    );

    if (stateUrl === canonicalCurrent) {
      syncedInitialUrlRef.current = true;
      const raw = `${window.location.pathname}${window.location.search}`;
      if (raw !== stateUrl) {
        // Canonicalize stale/extra URL parameters without another search.
        window.history.replaceState(null, "", stateUrl);
      }
      return;
    }

    if (!syncedInitialUrlRef.current) {
      syncedInitialUrlRef.current = true;
      // On first load the server may have resolved the mode from the saved
      // cookie while the URL omitted it. Make the mode explicit without
      // triggering a duplicate search/provider call.
      if (
        !hasExplicitMode &&
        parsedCurrent.query === query &&
        sameSearchFilters(parsedCurrent.filters, filters) &&
        buildSearchUrl(parsedCurrent.query, mode, parsedCurrent.filters) === stateUrl
      ) {
        window.history.replaceState(null, "", stateUrl);
        return;
      }
    }

    pendingLocalSignatureRef.current = null;
    if (navMode === "push") {
      window.history.pushState(null, "", stateUrl);
    } else {
      window.history.replaceState(null, "", stateUrl);
    }
    void runInteractiveSearch(query, mode, filters, stateUrl);
  }, [query, mode, filters, hasExplicitMode, runInteractiveSearch]);

  const updateFilter = <K extends keyof SearchFilters>(key: K, value: SearchFilters[K]) => {
    setFilters((previous) => {
      const next = { ...previous, [key]: value };
      if (
        (key === "savedFrom" || key === "savedTo") &&
        next.savedFrom &&
        next.savedTo &&
        next.savedFrom > next.savedTo
      ) {
        [next.savedFrom, next.savedTo] = [next.savedTo, next.savedFrom];
      }
      return next;
    });
  };

  const handleModeChange = (nextMode: SearchMode) => {
    setMode(nextMode);
  };

  const submitSearch = (rawValue: string, navigation: "push" | "replace") => {
    const trimmed = rawValue.trim().slice(0, 200);
    setInput(rawValue);
    if (trimmed) addRecentSearch(trimmed);
    navigateModeRef.current = navigation;
    setQuery(trimmed);
    if (!trimmed) {
      setResults([]);
      setTotal(0);
      setMeta({
        mode,
        appliedMode: "keyword",
        semanticApplied: false,
        notice: null,
      });
      setLoadMoreError(null);
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitSearch(input, "push");
  };

  const handleClearSearch = () => {
    submitSearch("", "replace");
  };

  const clearFilters = () => {
    setFilters(createDefaultSearchFilters());
  };

  const retrySearch = () => {
    const targetUrl = buildSearchUrl(query, mode, filters);
    void runInteractiveSearch(query, mode, filters, targetUrl);
  };

  const loadMore = async () => {
    if (
      !query.trim() ||
      isPending ||
      loadingMore ||
      loadingMoreRef.current ||
      results.length >= total
    ) {
      return;
    }
    const capturedSignature = buildSearchUrl(query, mode, filters);
    const capturedOffset = results.length;
    const requestId = ++loadMoreRequestRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);

    const inputPayload: SearchInput = {
      query,
      mode,
      filters,
      offset: capturedOffset,
      limit: SEARCH_PAGE_SIZE,
    };

    try {
      const result = await withTimeout(
        searchLibraryAction(inputPayload),
        30_000,
        "Search took too long. Check your connection and try again.",
      );

      if (requestId !== loadMoreRequestRef.current) return;
      const local = localStateRef.current;
      if (buildSearchUrl(local.query, local.mode, local.filters) !== capturedSignature) return;

      if (!result.ok || !result.data) {
        const message = result.error ?? "Could not load more results. Try again.";
        setLoadMoreError(message);
        toast.error(message);
        return;
      }

      const data = result.data;
      setResults((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...data.resources.filter((item) => !seen.has(item.id))];
      });
      setTotal(data.total);
      setMeta(metaFromResponse(data));
    } catch (error) {
      if (requestId !== loadMoreRequestRef.current) return;
      const message = isTimeoutError(error)
        ? "Search took too long. Check your connection and try again."
        : "Could not load more results. Check your connection and try again.";
      setLoadMoreError(message);
      toast.error(message);
    } finally {
      if (requestId === loadMoreRequestRef.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  };

  const handleProcessEmbeddings = async () => {
    setEmbeddingPending("process");
    try {
      const result = await processPendingEmbeddingsAction();
      if (result.data?.summary) setEmbeddingSummary(result.data.summary);
      if (!result.ok) {
        toast.error("Could not process embeddings", {
          description: result.error ?? "Try again in a moment.",
        });
        return;
      }
      const completed = result.data?.run.completed ?? 0;
      toast.success(
        completed > 0
          ? `Processed ${completed} embedding${completed === 1 ? "" : "s"}`
          : "Embedding check complete",
        { description: "Semantic search updates as embeddings finish." },
      );
      if (completed > 0) startTransition(() => router.refresh());
    } catch {
      toast.error("Could not process embeddings", {
        description: "Check your connection and try again.",
      });
    } finally {
      setEmbeddingPending(null);
    }
  };

  const handleRetryEmbeddings = async () => {
    setEmbeddingPending("retry");
    try {
      const result = await retryFailedEmbeddingsAction();
      if (result.data?.summary) setEmbeddingSummary(result.data.summary);
      if (!result.ok) {
        toast.error("Could not retry embeddings", {
          description: result.error ?? "Try again in a moment.",
        });
        return;
      }
      const requeued = result.data?.requeued ?? 0;
      toast.success(
        requeued > 0
          ? `Re-queued ${requeued} failed embedding${requeued === 1 ? "" : "s"}`
          : "No failed embeddings to retry",
        { description: "Queued jobs are processed in the background." },
      );
      if (requeued > 0) startTransition(() => router.refresh());
    } catch {
      toast.error("Could not retry embeddings", {
        description: "Check your connection and try again.",
      });
    } finally {
      setEmbeddingPending(null);
    }
  };

  const hasQuery = query.trim().length > 0;
  const activeFilters = activeFilterCount(filters);
  const hasFilters = activeFilters > 0;
  const loading = (searching || isPending) && hasQuery;
  const searchError = meta.notice?.code === "search_error" ? meta.notice.message : null;
  const degradationNotice = meta.notice && meta.notice.code !== "search_error" ? meta.notice : null;
  const hasPendingWork = status.pendingCount > 0 || status.queuedJobs > 0 || status.runningJobs > 0;
  const hasFailures = status.failedCount > 0 || status.failedJobs > 0;
  const showEmbeddingActions = status.storageReady && (hasPendingWork || hasFailures);
  const suggestionTags = tags.slice(0, 12);
  const activeModeOption = MODE_OPTIONS.find((option) => option.value === mode) ?? MODE_OPTIONS[2];
  const ActiveModeIcon = activeModeOption.icon;

  const modeStatusLabel = availability.available
    ? `${status.readyCount}/${status.totalCount} embeddings ready`
    : availability.code === "credential_missing"
      ? "Needs Gemini key"
      : availability.code === "embeddings_pending"
        ? "Preparing embeddings"
        : availability.code === "embeddings_failed"
          ? "Embedding failures"
          : availability.code === "storage_not_ready"
            ? "Migration needed"
            : "Semantic not ready";

  const searchPlaceholder =
    mode === "semantic"
      ? "Describe what you are looking for…"
      : "Search titles, descriptions, links, tags and collections…";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Search"
        description="Find saved resources with exact keywords, semantic meaning, or a hybrid of both. Filters run on the database."
        actions={
          <Badge variant={availability.available ? "success" : "outline"}>
            {availability.available ? "Semantic ready" : "Keyword always available"}
          </Badge>
        }
      />

      <form role="search" onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
        <SearchField
          id="search-page-input"
          value={input}
          onChange={setInput}
          onSubmit={() => submitSearch(input, "push")}
          placeholder={searchPlaceholder}
          size="lg"
        />
        <div className="flex shrink-0 gap-2">
          <Button type="submit" size="lg" className="h-12 flex-1 px-6 sm:flex-none">
            <Search />
            Search
          </Button>
          {(input.length > 0 || hasQuery) && (
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="h-12 px-4"
              onClick={handleClearSearch}
            >
              <X />
              Clear
            </Button>
          )}
        </div>
      </form>

      {/* Mode selector + embedding contract status */}
      <div className="border-border bg-card shadow-card flex flex-col gap-3 rounded-xl border p-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
            <ActiveModeIcon className="size-3.5" aria-hidden />
            Search mode
          </span>
          <div
            role="group"
            aria-label="Search mode"
            className="border-border bg-background inline-flex rounded-lg border p-0.5"
          >
            {MODE_OPTIONS.map((option) => {
              const Icon = option.icon;
              const active = mode === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  title={option.description}
                  onClick={() => handleModeChange(option.value)}
                  className={cn(
                    "focus-visible:ring-ring inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
                    active
                      ? "bg-secondary text-secondary-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" aria-hidden />
                  {option.label}
                </button>
              );
            })}
          </div>
          <span className="text-muted-foreground text-xs">{activeModeOption.description}</span>
        </div>
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
          <span className="flex items-center gap-1.5">
            <Database className="size-3.5" aria-hidden />
            {embeddingProviderLabel} ·{" "}
            <code className="font-mono">{config?.model ?? embeddingModelLabel}</code> ·{" "}
            {config?.dimensions ?? 768}d cosine
          </span>
          <Badge variant={availability.available ? "success" : "outline"}>{modeStatusLabel}</Badge>
          {status.totalCount > 0 && (
            <span>
              {status.readyCount} ready · {status.pendingCount} pending · {status.failedCount}{" "}
              failed
            </span>
          )}
          {!availability.available && (
            <Link href="/settings" className="text-primary font-medium hover:underline">
              Embedding settings
            </Link>
          )}
        </div>
      </div>

      {/* Filters: collapsible on phones so results stay close to the search box. */}
      <div className="sm:hidden">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full justify-between"
          aria-expanded={filtersOpen}
          aria-controls="search-filters-panel"
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <span className="flex items-center gap-1.5">
            <SlidersHorizontal className="size-3.5" aria-hidden />
            Filters
            {activeFilters > 0 ? ` (${activeFilters})` : ""}
          </span>
          {filtersOpen ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
        </Button>
      </div>
      <div
        id="search-filters-panel"
        className={cn(
          "border-border bg-card shadow-card flex-col gap-3 rounded-xl border p-3.5 sm:flex",
          filtersOpen ? "flex" : "hidden",
        )}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-muted-foreground hidden items-center gap-1.5 text-xs font-medium sm:flex">
            <SlidersHorizontal className="size-3.5" aria-hidden />
            Filters
          </span>
          <div className="w-[calc(50%-0.375rem)] sm:w-36">
            <label htmlFor="search-type" className="sr-only">
              Resource type
            </label>
            <Select
              id="search-type"
              value={filters.type}
              onChange={(event) => updateFilter("type", event.target.value as ResourceType | "all")}
            >
              <option value="all">All types</option>
              {resourceTypes.map((item) => (
                <option key={item} value={item}>
                  {resourceTypeMeta[item].label}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-[calc(50%-0.375rem)] sm:w-40">
            <label htmlFor="search-collection" className="sr-only">
              Collection
            </label>
            <Select
              id="search-collection"
              value={filters.collectionId}
              onChange={(event) => updateFilter("collectionId", event.target.value)}
            >
              <option value="all">All collections</option>
              {collections.map((collection) => (
                <option key={collection.id} value={collection.id}>
                  {collection.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-[calc(50%-0.375rem)] sm:w-36">
            <label htmlFor="search-tag" className="sr-only">
              Tag
            </label>
            <Select
              id="search-tag"
              value={filters.tagId}
              onChange={(event) => updateFilter("tagId", event.target.value)}
            >
              <option value="all">All tags</option>
              {tags.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  #{tag.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-[calc(50%-0.375rem)] sm:w-40">
            <label htmlFor="search-status" className="sr-only">
              Status
            </label>
            <Select
              id="search-status"
              value={filters.status}
              onChange={(event) => updateFilter("status", event.target.value as SearchStatusFilter)}
            >
              <option value="all">All active</option>
              <option value="unread">Unread</option>
              <option value="learning">In progress</option>
              <option value="completed">Completed</option>
              <option value="archived">Archived</option>
            </Select>
          </div>
          <div className="w-[calc(50%-0.375rem)] sm:w-40">
            <label htmlFor="search-sort" className="sr-only">
              Sort
            </label>
            <Select
              id="search-sort"
              value={filters.sort}
              onChange={(event) => updateFilter("sort", event.target.value as SearchSort)}
            >
              <option value="relevance">Best match</option>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="updated">Recently updated</option>
              <option value="title">Title A–Z</option>
            </Select>
          </div>
          <div className="w-[calc(50%-0.375rem)] sm:w-36">
            <label htmlFor="search-from" className="sr-only">
              Saved from date
            </label>
            <Input
              id="search-from"
              type="date"
              value={filters.savedFrom ?? ""}
              max={filters.savedTo ?? undefined}
              onChange={(event) => updateFilter("savedFrom", event.target.value || null)}
              title="Saved from"
            />
          </div>
          <div className="w-[calc(50%-0.375rem)] sm:w-36">
            <label htmlFor="search-to" className="sr-only">
              Saved to date
            </label>
            <Input
              id="search-to"
              type="date"
              value={filters.savedTo ?? ""}
              min={filters.savedFrom ?? undefined}
              onChange={(event) => updateFilter("savedTo", event.target.value || null)}
              title="Saved to"
            />
          </div>
          <label className="text-muted-foreground flex cursor-pointer items-center gap-2 text-sm select-none">
            <Switch
              checked={filters.favoritesOnly}
              onCheckedChange={(checked) => updateFilter("favoritesOnly", checked)}
              aria-label="Favorites only"
            />
            Favorites only
          </label>
          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              <X />
              Clear filters
            </Button>
          )}
          <div
            className="border-border bg-background ml-auto flex items-center gap-0.5 rounded-lg border p-0.5"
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

      {/* Results or discovery panel */}
      <div aria-busy={loading} className="contents">
        {!hasQuery ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="border-border bg-card shadow-card rounded-xl border p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <History className="text-muted-foreground size-4" aria-hidden />
                  Recent searches
                </h2>
                {recentSearches.length > 0 && (
                  <Button variant="ghost" size="sm" onClick={clearRecentSearches}>
                    <Trash2 />
                    Clear all
                  </Button>
                )}
              </div>
              {recentSearches.length > 0 ? (
                <ul className="mt-3 flex flex-col gap-1">
                  {recentSearches.map((entry) => (
                    <li key={entry.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => submitSearch(entry.query, "push")}
                        className="hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none"
                      >
                        <Clock className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
                        <span className="truncate">{entry.query}</span>
                      </button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove recent search: ${entry.query}`}
                        onClick={() => removeRecentSearch(entry.id)}
                      >
                        <X />
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground mt-3 text-sm">
                  No recent searches yet. Searches you run appear here in this browser.
                </p>
              )}
            </section>

            <section className="border-border bg-card shadow-card rounded-xl border p-5">
              <h2 className="text-sm font-semibold">Try your tags</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                Suggestions come from tags on your saved resources.
              </p>
              {suggestionTags.length > 0 ? (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {suggestionTags.map((tag) => (
                    <li key={tag.id}>
                      <button
                        type="button"
                        onClick={() => submitSearch(tag.name, "push")}
                        className="border-border bg-background hover:border-primary/40 hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
                      >
                        <Search className="size-3" aria-hidden />#{tag.name}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground mt-3 text-sm">
                  Tags you add to resources will appear here.
                </p>
              )}
            </section>

            <section className="border-border bg-card shadow-card rounded-xl border p-5 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Sparkles className="text-primary size-4" aria-hidden />
                  How search works
                </h2>
                <Badge variant={availability.available ? "success" : "outline"}>
                  {modeStatusLabel}
                </Badge>
              </div>
              <div className="mt-3 grid gap-3 text-xs leading-relaxed sm:grid-cols-3">
                <div className="border-border bg-background/50 rounded-lg border p-3">
                  <p className="font-medium">Keyword</p>
                  <p className="text-muted-foreground mt-1">
                    PostgreSQL full-text search with prefix matching and relevance ranking over
                    titles, descriptions, links, types, tags and collection names.
                  </p>
                </div>
                <div className="border-border bg-background/50 rounded-lg border p-3">
                  <p className="font-medium">Semantic</p>
                  <p className="text-muted-foreground mt-1">
                    Compares your query with 768-dimensional embeddings of stored resource metadata
                    using cosine similarity. The embedding provider follows your active AI provider.
                    No external pages are fetched.
                  </p>
                </div>
                <div className="border-border bg-background/50 rounded-lg border p-3">
                  <p className="font-medium">Hybrid</p>
                  <p className="text-muted-foreground mt-1">
                    Fuses keyword and semantic candidates with reciprocal rank fusion (k = 60) and
                    deduplicates resources. Falls back to keyword search when embeddings are
                    unavailable.
                  </p>
                </div>
              </div>
              <div className="text-muted-foreground mt-3 flex flex-col gap-2 text-xs leading-relaxed">
                <p>
                  Embedding model:{" "}
                  <code className="font-mono">{config?.model ?? embeddingModelLabel}</code> via{" "}
                  {embeddingProviderLabel} · {config?.dimensions ?? 768} dimensions · v
                  {config?.embeddingVersion ?? 1}. The embedding model follows your active AI
                  provider, so there is no separate embedding setting. {availability.message}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {status.storageReady && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleProcessEmbeddings()}
                        disabled={
                          embeddingPending !== null || !availability.canProcess || !hasPendingWork
                        }
                      >
                        {embeddingPending === "process" ? (
                          <Loader2 className="animate-spin" />
                        ) : (
                          <RefreshCw />
                        )}
                        {embeddingPending === "process" ? "Processing…" : "Process pending"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleRetryEmbeddings()}
                        disabled={embeddingPending !== null || !hasFailures}
                      >
                        {embeddingPending === "retry" ? (
                          <Loader2 className="animate-spin" />
                        ) : (
                          <RefreshCw />
                        )}
                        {embeddingPending === "retry" ? "Retrying…" : "Retry failed"}
                      </Button>
                    </>
                  )}
                  <Button asChild variant="ghost" size="sm">
                    <Link href="/settings">Embedding settings</Link>
                  </Button>
                </div>
              </div>
            </section>

            <div className="lg:col-span-2">
              <EmptyState
                icon={<Search />}
                title="Search your library"
                description="Type a keyword or phrase above, or pick a recent search or tag to get started. Keyword search always works; semantic and hybrid need a saved Gemini key and ready embeddings."
              />
            </div>
          </div>
        ) : loading ? (
          <ResourceGridSkeleton count={6} view={view} />
        ) : searchError ? (
          <EmptyState
            icon={<AlertTriangle />}
            title="Search is unavailable right now"
            description={searchError}
            action={
              <Button variant="outline" onClick={retrySearch}>
                <RefreshCw />
                Try again
              </Button>
            }
          />
        ) : (
          <>
            {degradationNotice && (
              <div
                role="status"
                className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-800 sm:flex-row sm:items-center sm:justify-between dark:text-amber-200"
              >
                <div className="flex items-start gap-2">
                  <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>{degradationNotice.message}</span>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {showEmbeddingActions && hasPendingWork && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleProcessEmbeddings()}
                      disabled={embeddingPending !== null || !availability.canProcess}
                    >
                      {embeddingPending === "process" ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <RefreshCw />
                      )}
                      Process pending
                    </Button>
                  )}
                  {showEmbeddingActions && hasFailures && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleRetryEmbeddings()}
                      disabled={embeddingPending !== null}
                    >
                      {embeddingPending === "retry" ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <RefreshCw />
                      )}
                      Retry failed
                    </Button>
                  )}
                  {(availability.code === "credential_missing" ||
                    availability.code === "encryption_not_configured") && (
                    <Button asChild variant="ghost" size="sm">
                      <Link href="/settings">Open settings</Link>
                    </Button>
                  )}
                </div>
              </div>
            )}

            {results.length > 0 ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-muted-foreground text-sm" aria-live="polite">
                    <span className="text-foreground font-medium">
                      {pluralize(total, "result")}
                    </span>{" "}
                    for “{query}”
                  </p>
                  <Badge variant="outline" className="gap-1.5">
                    {meta.appliedMode === "semantic" ? (
                      <Sparkles className="size-3" aria-hidden />
                    ) : meta.appliedMode === "hybrid" ? (
                      <Layers className="size-3" aria-hidden />
                    ) : (
                      <Search className="size-3" aria-hidden />
                    )}
                    {appliedModeLabel(meta)}
                  </Badge>
                </div>
                <ResourceGrid resources={results} view={view} />
                {loadMoreError && (
                  <p role="alert" className="text-destructive text-center text-xs font-medium">
                    {loadMoreError}
                  </p>
                )}
                {results.length < total && (
                  <div className="flex flex-col items-center gap-2 pt-1">
                    <Button
                      variant="outline"
                      onClick={() => void loadMore()}
                      disabled={loadingMore || isPending}
                    >
                      {loadingMore ? <Loader2 className="animate-spin" /> : null}
                      {loadingMore ? "Loading…" : "Load more"}
                    </Button>
                    <p className="text-muted-foreground text-xs">
                      Showing {results.length} of {total}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <EmptyState
                icon={<Search />}
                title={`No results for “${query}”`}
                description={
                  hasFilters
                    ? "Some filters may be hiding matches. Clear the filters or try a different search."
                    : mode === "semantic"
                      ? "Semantic search looks for meaning rather than exact words. Try Hybrid or Keyword mode, or rephrase your search."
                      : mode === "hybrid"
                        ? "Try Keyword mode for exact words, or check the spelling. Search covers titles, descriptions, links, tags and collection names."
                        : "Try a shorter keyword, or check the spelling. Keyword search covers titles, descriptions, links, types, tags and collection names."
                }
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    {hasFilters && (
                      <Button variant="outline" onClick={clearFilters}>
                        <X />
                        Clear filters
                      </Button>
                    )}
                    {mode !== "keyword" && (
                      <Button variant="outline" onClick={() => handleModeChange("keyword")}>
                        <Search />
                        Try keyword search
                      </Button>
                    )}
                    <Button variant="outline" asChild>
                      <Link href="/resources">Browse all resources</Link>
                    </Button>
                  </div>
                }
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
