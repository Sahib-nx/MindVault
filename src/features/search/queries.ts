import "server-only";

import { AIError } from "@/lib/ai/errors";
import { getResourcesByIds, listResources } from "@/features/library/queries";
import type { ResourceFilters, ResourceSort } from "@/features/library/types";
import {
  getQueryEmbeddingForUser,
  loadEmbeddingSettingsSummary,
} from "@/lib/embeddings/embedding-service";
import type { EmbeddingSettingsSummary } from "@/lib/embeddings/types";
import { createClient } from "@/lib/supabase/server";
import {
  runSearch,
  type SearchHybridArgs,
  type SearchRankingArgs,
  type SearchSemanticArgs,
} from "@/features/search/search-core";
import type { SearchInput, SearchResponse } from "@/features/search/types";

type Supabase = Awaited<ReturnType<typeof createClient>>;

function rankingParams(args: SearchRankingArgs) {
  return {
    p_query: args.query,
    p_type: args.type,
    p_collection_id: args.collectionId,
    p_tag_id: args.tagId,
    p_favorites_only: args.favoritesOnly,
    p_status: args.status,
    p_saved_from: args.savedFrom,
    p_saved_to: args.savedTo,
    p_sort: args.sort,
    p_limit: args.limit,
    p_offset: args.offset,
  };
}

async function callKeywordRpc(supabase: Supabase, args: SearchRankingArgs): Promise<unknown> {
  const { data, error } = await supabase.rpc("search_resources_keyword", rankingParams(args));
  if (error) throw error;
  return data;
}

async function callSemanticRpc(supabase: Supabase, args: SearchSemanticArgs): Promise<unknown> {
  const { data, error } = await supabase.rpc("search_resources_semantic", {
    p_query_embedding: args.queryEmbedding,
    p_provider: args.provider,
    p_model: args.model,
    p_embedding_version: args.embeddingVersion,
    ...rankingParams(args),
  });
  if (error) throw error;
  return data;
}

async function callHybridRpc(supabase: Supabase, args: SearchHybridArgs): Promise<unknown> {
  const { data, error } = await supabase.rpc("search_resources_hybrid", {
    p_query: args.query,
    p_query_embedding: args.queryEmbedding,
    p_provider: args.provider,
    p_model: args.model,
    p_embedding_version: args.embeddingVersion,
    p_type: args.type,
    p_collection_id: args.collectionId,
    p_tag_id: args.tagId,
    p_favorites_only: args.favoritesOnly,
    p_status: args.status,
    p_saved_from: args.savedFrom,
    p_saved_to: args.savedTo,
    p_sort: args.sort,
    p_limit: args.limit,
    p_offset: args.offset,
  });
  if (error) throw error;
  return data;
}

function legacySort(sort: SearchInput["filters"]["sort"]): ResourceSort {
  return sort === "relevance" ? "newest" : sort;
}

function legacyFilters(input: SearchInput): ResourceFilters {
  const filters = input.filters;
  return {
    preset: "all",
    text: input.query.trim(),
    type: filters.type,
    collectionId: filters.collectionId === "all" ? null : filters.collectionId,
    tagId: filters.tagId === "all" ? null : filters.tagId,
    favoritesOnly: filters.favoritesOnly,
    status: filters.status === "all" ? undefined : filters.status,
    sort: legacySort(filters.sort),
  };
}

export interface SearchResourcesOptions {
  /** Optional pre-loaded embedding summary to avoid a duplicate status query. */
  embeddingSummary?: EmbeddingSettingsSummary;
  /** Existing request-scoped RLS client. */
  client?: Supabase;
}

/**
 * Server-side Phase 5 search for the signed-in user.
 *
 * Identity comes only from verified Supabase claims; ordinary RPC calls and
 * result hydration use the user-scoped RLS client. Embedding status is loaded
 * through the user's own aggregate RPC and query embeddings use only the
 * user's encrypted BYOK Gemini credential.
 */
export async function searchResourcesForUser(
  input: SearchInput,
  options: SearchResourcesOptions = {},
): Promise<SearchResponse> {
  const supabase = options.client ?? (await createClient());
  const { data: claims, error } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (error || !userId) {
    throw new AIError("unauthorized", { message: "Your session has ended. Sign in again." });
  }

  let summary: EmbeddingSettingsSummary | null = options.embeddingSummary ?? null;

  return runSearch(input, {
    keyword: (args) => callKeywordRpc(supabase, args),
    semantic: (args) => callSemanticRpc(supabase, args),
    hybrid: (args) => callHybridRpc(supabase, args),
    getQueryEmbedding: (query, config) => getQueryEmbeddingForUser(userId, query, config),
    loadEmbeddingSettings: async () => {
      if (!summary) {
        summary = await loadEmbeddingSettingsSummary(userId, supabase);
      }
      return summary;
    },
    hydrateResources: (ids) => getResourcesByIds(ids, supabase),
    fallbackKeyword: (fallbackInput) =>
      listResources(
        legacyFilters(fallbackInput),
        fallbackInput.offset ?? 0,
        fallbackInput.limit ?? 24,
      ),
  });
}
