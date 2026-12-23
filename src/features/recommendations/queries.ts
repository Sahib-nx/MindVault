import "server-only";

import { createClient } from "@/lib/supabase/server";
import { getResourcesByIds } from "@/features/library/queries";
import { loadActiveEmbeddingContext } from "@/lib/embeddings/embedding-service";
import {
  buildPersonalizedRecommendations,
  buildRelatedRecommendations,
  type EmbeddingContextValues,
  type RecommendRelatedInput,
  type RecommendationRow,
  type RecommendationRpcResult,
} from "@/features/recommendations/recommendation-core";
import type { RecommendationResult } from "@/features/recommendations/types";

export type { Recommendation, RecommendationResult } from "@/features/recommendations/types";
export type {
  RecommendationExplanation,
  RecommendationReason,
} from "@/features/rediscover/ranking";

export type PersonalizedRecommendationResult = RecommendationResult;

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function loadEmbeddingContextValues(
  userId: string,
  supabase: Supabase,
): Promise<EmbeddingContextValues> {
  const context = await loadActiveEmbeddingContext(userId, supabase);
  return {
    provider: context.config?.provider ?? null,
    model: context.config?.model ?? null,
    embeddingVersion: context.config?.embeddingVersion ?? null,
  };
}

function createRpcCaller(supabase: Supabase) {
  return async (input: RecommendRelatedInput): Promise<RecommendationRpcResult> => {
    const { data, error } = await supabase.rpc("recommend_related_resources", {
      p_resource_id: input.resourceId,
      p_provider: input.provider,
      p_model: input.model,
      p_embedding_version: input.embeddingVersion,
      p_limit: input.limit,
    });
    const rows = Array.isArray(data) ? (data as unknown as RecommendationRow[]) : [];
    return { rows, error: error ? { code: error.code, message: error.message } : null };
  };
}

/**
 * Related resources for one owned resource.
 *
 * Uses the ACTIVE provider's embedding space when the source resource already
 * has a ready vector. Otherwise it falls back to shared tags, collections and
 * type. No provider call is made, so opening a page never costs money, and no
 * vectors from another provider are ever compared. Dismissed or recently
 * revisited candidates are filtered by the database helper.
 */
export async function getRelatedResources(
  resourceId: string,
  limit = 6,
): Promise<RecommendationResult> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { items: [], storageReady: false, usedEmbeddings: false };

  return buildRelatedRecommendations(
    {
      loadEmbeddingContext: () => loadEmbeddingContextValues(userId, supabase),
      recommendRelated: createRpcCaller(supabase),
      hydrateResources: (ids) => getResourcesByIds(ids, supabase),
    },
    resourceId,
    limit,
  );
}

/**
 * Picks up to two real seeds from the user's library: the latest favourite,
 * the latest in-progress resource and, if needed, the latest active save.
 * Empty libraries or libraries with one resource simply return no
 * recommendations instead of inventing activity.
 */
async function loadSeedIds(supabase: Supabase, userId: string): Promise<string[]> {
  const select = "id";
  const [favorite, learning, latest] = await Promise.all([
    supabase
      .from("resources")
      .select(select)
      .eq("user_id", userId)
      .eq("is_favorite", true)
      .neq("status", "archived")
      .order("saved_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("resources")
      .select(select)
      .eq("user_id", userId)
      .eq("status", "learning")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("resources")
      .select(select)
      .eq("user_id", userId)
      .neq("status", "archived")
      .order("saved_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const firstError = favorite.error ?? learning.error ?? latest.error;
  if (firstError) {
    throw new Error(`loadRecommendationSeeds failed: ${firstError.message}`);
  }

  const ids: string[] = [];
  for (const row of [favorite.data, learning.data, latest.data]) {
    const id = (row as { id?: string } | null)?.id;
    if (id && !ids.includes(id)) ids.push(id);
    if (ids.length >= 2) break;
  }
  return ids;
}

/**
 * Personalized recommendations for the Rediscover page and Overview preview.
 *
 * Seeds come from real library signals (favourite, in progress, newest save).
 * Each seed calls the existing related-resource helper; the active embedding
 * space is reused only when its vectors are already ready, otherwise shared
 * tags/collections/type are used. No AI provider is called, no full library is
 * uploaded, and missing credentials never block the page.
 */
export async function getPersonalizedRecommendations(
  limit = 4,
): Promise<PersonalizedRecommendationResult> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { items: [], storageReady: false, usedEmbeddings: false };

  return buildPersonalizedRecommendations(
    {
      loadEmbeddingContext: () => loadEmbeddingContextValues(userId, supabase),
      loadSeedIds: () => loadSeedIds(supabase, userId),
      recommendRelated: createRpcCaller(supabase),
      hydrateResources: (ids) => getResourcesByIds(ids, supabase),
    },
    limit,
  );
}

/**
 * "Because you saved this" recommendations seeded by the most recent favourite.
 * Kept as a small compatibility helper; new surfaces use
 * getPersonalizedRecommendations instead.
 */
export async function getRecommendationsFromFavourite(limit = 4): Promise<RecommendationResult> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { items: [], storageReady: false, usedEmbeddings: false };

  const { data: seed, error } = await supabase
    .from("resources")
    .select("id")
    .eq("user_id", userId)
    .eq("is_favorite", true)
    .neq("status", "archived")
    .order("saved_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return { items: [], storageReady: true, usedEmbeddings: false };
  if (!seed?.id) return { items: [], storageReady: true, usedEmbeddings: false };

  return getRelatedResources(seed.id as string, limit);
}
