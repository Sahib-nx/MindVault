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
import { SEARCH_PAGE_SIZE, type SearchResponse } from "@/features/search/types";
import { loadEmbeddingSettingsSummary } from "@/lib/embeddings/embedding-service";
import { getCurrentUser } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Search",
};

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const parsed = parseSearchUrlParams(params);
  const hasExplicitMode = isSearchMode(first(params.mode));

  let initialMode = parsed.mode;
  if (!hasExplicitMode) {
    const cookieStore = await cookies();
    const storedMode = cookieStore.get(SEARCH_MODE_COOKIE)?.value;
    if (isSearchMode(storedMode)) initialMode = storedMode;
  }

  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const supabase = await createClient();
  const embeddingSummary = await loadEmbeddingSettingsSummary(user.id, supabase);

  let initial: SearchResponse;
  if (parsed.query) {
    try {
      initial = await searchResourcesForUser(
        {
          query: parsed.query,
          mode: initialMode,
          filters: parsed.filters,
          offset: 0,
          limit: SEARCH_PAGE_SIZE,
        },
        { embeddingSummary, client: supabase },
      );
    } catch {
      // Never surface internal database/provider details; the search view shows
      // a safe error state with a retry action.
      initial = {
        resources: [],
        total: 0,
        mode: initialMode,
        appliedMode: "keyword",
        semanticApplied: false,
        notice: {
          code: "search_error",
          message: "Could not search your library. Try again.",
        },
        offset: 0,
        limit: SEARCH_PAGE_SIZE,
      };
    }
  } else {
    initial = {
      resources: [],
      total: 0,
      mode: initialMode,
      appliedMode: "keyword",
      semanticApplied: false,
      notice: null,
      offset: 0,
      limit: SEARCH_PAGE_SIZE,
    };
  }

  const initialSignature = buildSearchUrl(parsed.query, initialMode, parsed.filters);

  return (
    <Suspense fallback={<SearchLoading />}>
      <SearchView
        initialQuery={parsed.query}
        initialMode={initialMode}
        initialFilters={parsed.filters}
        initial={initial}
        initialSignature={initialSignature}
        hasExplicitMode={hasExplicitMode}
        initialEmbeddingSummary={embeddingSummary}
      />
    </Suspense>
  );
}
