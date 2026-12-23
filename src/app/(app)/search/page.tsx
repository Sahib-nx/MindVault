import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { SearchLoading, SearchView } from "@/features/search/search-view";
import {
  SEARCH_MODE_COOKIE,
  buildSearchUrl,
  isSearchMode,
  parseSearchUrlParams,
} from "@/features/search/params";
import { searchResourcesForUser } from "@/features/search/queries";
import {
  SEARCH_PAGE_SIZE,
  type SearchFilters,
  type SearchMode,
  type SearchResponse,
} from "@/features/search/types";
import { getVerifiedSessionClaims } from "@/lib/auth/server";
import { emptyEmbeddingStatus } from "@/lib/embeddings/status-utils";
import type { EmbeddingSettingsSummary } from "@/lib/embeddings/types";

export const metadata: Metadata = {
  title: "Search",
};

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

function emptySearchResponse(mode: SearchMode): SearchResponse {
  return {
    resources: [],
    total: 0,
    mode,
    appliedMode: "keyword",
    semanticApplied: false,
    notice: null,
    offset: 0,
    limit: SEARCH_PAGE_SIZE,
  };
}

/**
 * Lightweight placeholder summary so the Search shell renders immediately
 * without waiting on `user_settings`, embedding counts or credential metadata.
 * `SearchView` fetches the real status non-blockingly after mount.
 */
function placeholderEmbeddingSummary(): EmbeddingSettingsSummary {
  return {
    activeProvider: null,
    activeProviderDisplayName: null,
    answerModelId: null,
    answerModelDisplayName: null,
    config: null,
    embeddingModelDisplayName: null,
    status: emptyEmbeddingStatus(false),
    credentialConfigured: false,
    encryptionConfigured: true,
  };
}

async function InitialSearchResults({
  query,
  mode,
  filters,
  signature,
  hasExplicitMode,
}: {
  query: string;
  mode: SearchMode;
  filters: SearchFilters;
  signature: string;
  hasExplicitMode: boolean;
}) {
  let initial: SearchResponse;
  try {
    initial = await searchResourcesForUser({
      query,
      mode,
      filters,
      offset: 0,
      limit: SEARCH_PAGE_SIZE,
    });
  } catch {
    initial = {
      ...emptySearchResponse(mode),
      notice: {
        code: "search_error",
        message: "Could not search your library. Try again.",
      },
    };
  }

  return (
    <SearchView
      initialQuery={query}
      initialMode={mode}
      initialFilters={filters}
      initial={initial}
      initialSignature={signature}
      hasExplicitMode={hasExplicitMode}
      initialEmbeddingSummary={placeholderEmbeddingSummary()}
      deferEmbeddingSummary
    />
  );
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [params, cookieStore, session] = await Promise.all([
    searchParams,
    cookies(),
    getVerifiedSessionClaims(),
  ]);
  if (!session) redirect("/login");

  const parsed = parseSearchUrlParams(params);
  const hasExplicitMode = isSearchMode(first(params.mode));

  let initialMode = parsed.mode;
  if (!hasExplicitMode) {
    const storedMode = cookieStore.get(SEARCH_MODE_COOKIE)?.value;
    if (isSearchMode(storedMode)) initialMode = storedMode;
  }

  const initialSignature = buildSearchUrl(parsed.query, initialMode, parsed.filters);

  // Empty Search opens immediately with zero database, embedding or AI lookups.
  if (!parsed.query) {
    return (
      <SearchView
        initialQuery=""
        initialMode={initialMode}
        initialFilters={parsed.filters}
        initial={emptySearchResponse(initialMode)}
        initialSignature={initialSignature}
        hasExplicitMode={hasExplicitMode}
        initialEmbeddingSummary={placeholderEmbeddingSummary()}
        deferEmbeddingSummary
      />
    );
  }

  // Non-empty deep-link searches run inside a genuine async Suspense boundary.
  return (
    <Suspense fallback={<SearchLoading />}>
      <InitialSearchResults
        query={parsed.query}
        mode={initialMode}
        filters={parsed.filters}
        signature={initialSignature}
        hasExplicitMode={hasExplicitMode}
      />
    </Suspense>
  );
}
